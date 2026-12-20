const express = require("express");
const passport = require("../passport");
const User = require("../../models/User");
const { renderLoginPage, renderAuthorizePage } = require("../views");
const { saveStoreNow } = require("../../models/Store");
const { syncRoleConnectionForUser } = require("../services/discordRoleConnectionService");
const UserActivityLog = require("../../models/UserActivityLog");
const { RECAPTCHA_SITE_KEY, RECAPTCHA_SECRET_KEY } = require("../../config");
const { defaultService: applicationDmAuthService } = require('./applicationAuth');
const {
  getClientIp,
  checkLoginBruteForce,
  recordFailedLogin,
  clearFailedLogin,
  assertNotAdminForPasswordLogin
} = require("../services/ddosAndExploitGuardService");

async function syncLinkedRoleMetadata(user, session = null) {
  if (!user?.discordId) return;

  const accessToken = user.discordAccessToken || session?.discordAccessToken;
  const applicationId = process.env.DISCORD_ROLE_CONNECTION_APPLICATION_ID;
  if (!accessToken || !applicationId) return;

  await syncRoleConnectionForUser(user, accessToken, applicationId, {});
}

const router = express.Router();

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function findPortalUser(username) {
  const value = String(username || '').trim();
  if (!value) return null;
  const exact = new RegExp(`^${escapeRegex(value)}$`, 'i');
  return User.findOne({ $or: [
    { username: exact },
    { discordUsername: exact },
    { discordId: value }
  ] });
}

function isStrongPassword(password) {
  const value = String(password || '');
  return value.length >= 10 && /[a-z]/i.test(value) && /\d/.test(value);
}

async function tryAutoSyncRoles(user) {
  if (!user?.robloxId || !user?.discordId) return;
  const { getDiscordClient } = require("../../bot/discordClient");
  const { syncMemberRoles } = require("../../bot/services/roleSyncService");
  const { TARGET_GUILD_ID } = require("../../config");
  const client = getDiscordClient();
  if (!client?.isReady()) return;
  const guild = await client.guilds.fetch(TARGET_GUILD_ID);
  const member = await guild.members.fetch(user.discordId);
  await syncMemberRoles(guild, member, parseInt(user.robloxId, 10), user.robloxUsername);
}

const axios = require('axios');
const crypto = require('crypto');
const discordLogger = require('../../bot/services/discordLogger');
const logger = require('../../utils/logger');

async function logWebLogin(user, req) {
  try {
    const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || 'Bilinmiyor';
    let location = 'Bilinmiyor';

    if (ip && ip !== '::1' && ip !== '127.0.0.1' && ip !== 'Bilinmiyor') {
      try {
        const geoRes = await axios.get(`http://ip-api.com/json/${ip.split(',')[0].trim()}`);
        if (geoRes.data && geoRes.data.status === 'success') {
          location = `${geoRes.data.city}, ${geoRes.data.country}`;
        }
      } catch (e) { }
    }

    const message = `**Web Girişi Yapıldı**\n**Kullanıcı:** ${user.username || user.discordUsername || "Bilinmiyor"} (${user.discordId})\n**IP:** ${ip}\n**Konum:** ${location}`;

    const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
    const btn = new ButtonBuilder()
      .setLabel('Canlı İzle / Geçmişi Gör')
      .setStyle(ButtonStyle.Link)
      .setURL(`${process.env.BASE_URL || 'https://eko.hs.vc'}/debug?watch=${user.discordId}`);

    const row = new ActionRowBuilder().addComponents(btn);
    await discordLogger.sendLog('web', message, null, 'INFO', row);

    // Activity logging
    UserActivityLog.log(user.discordId, UserActivityLog.ACTIVITY_TYPES.LOGIN, {
      ip: ip,
      location: location,
      source: 'web'
    });

    // Personal user log channel activity
    try {
      const { getDiscordClient } = require("../../bot/discordClient");
      const { logTrustUserActivity } = require("../../bot/services/security/trustScoreService");
      const client = getDiscordClient();
      if (client && user.discordId) {
        logTrustUserActivity(client, user.discordId, "Web Portalı Girişi Yapıldı", `🌐 **IP Adresi:** \`${ip}\`\n📍 **Konum:** ${location}\n🔑 **Giriş Yöntemi:** Web Oturumu`, "🌐").catch(() => {});
      }
    } catch (_) {}
  } catch (err) {
    console.error("[logWebLogin] Error:", err.message);
  }
}

/**
 * Generate a random 6-digit password
 */
function generatePassword() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

router.get("/login", (req, res) => {
  const { error } = req.query;
  let errorMsg = null;
  if (error === "discord") {
    errorMsg = "Discord ile giriş yapılırken bir hata oluştu.";
  } else if (error === "unauthorized") {
    errorMsg = "Bu sayfaya erişmek için giriş yapmalısınız.";
  } else if (error) {
    errorMsg = "Giriş başarısız oldu.";
  }
  res.send(renderLoginPage(errorMsg));
});

const bcrypt = require("bcrypt");

async function resolveDiscordUser(username) {
  const { getDiscordClient } = require("../../bot/discordClient");
  const { TARGET_GUILD_ID, GUILD2_ID } = require("../../config");
  const client = getDiscordClient();
  if (!client || !client.isReady()) throw new Error("Discord botu aktif değil.");

  if (/^\d{17,20}$/.test(username)) {
    return await client.users.fetch(username).catch(() => null);
  }

  const wanted = String(username).replace(/^@/, '').toLocaleLowerCase('tr');
  for (const guildId of [...new Set([TARGET_GUILD_ID, GUILD2_ID].filter(Boolean))]) {
    const guild = await client.guilds.fetch(guildId).catch(() => null);
    if (!guild) continue;
    const members = await guild.members.fetch().catch(() => null);
    const member = members?.find((m) => [m.user.username, m.user.globalName, m.nickname]
      .filter(Boolean)
      .some((name) => String(name).toLocaleLowerCase('tr') === wanted));
    if (member) return member.user;
  }
  return null;
}

// --- Discord Auth Routes ---
// Girişten sonra dönülecek site içi adres (yalnızca "/..." kabul edilir)
function parseSafeReturnPath(raw) {
  const s = String(raw || "").trim();
  if (s.startsWith("/") && !s.startsWith("//")) return s;
  return "";
}

function readCookieValue(req, name) {
  const raw = String(req.headers?.cookie || "");
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      try { return decodeURIComponent(part.slice(idx + 1).trim()); } catch { return ""; }
    }
  }
  return "";
}

function rememberReturnTo(req, res) {
  const next = parseSafeReturnPath(req.query.next || req.query.returnTo || req.query.redirect);
  if (next) {
    if (req.session) req.session.returnTo = next;
    if (res && typeof res.cookie === "function") {
      res.cookie("oauth_return_to", next, { httpOnly: true, sameSite: "lax", maxAge: 10 * 60 * 1000 });
    }
  }
}

function takeReturnTo(req, fallback, res) {
  const fromSession = parseSafeReturnPath(req.session?.returnTo);
  const fromCookie = parseSafeReturnPath(readCookieValue(req, "oauth_return_to"));
  if (req.session) delete req.session.returnTo;
  if (res && typeof res.clearCookie === "function") {
    res.clearCookie("oauth_return_to");
  }
  return fromSession || fromCookie || fallback;
}

router.get("/auth/discord", (req, res, next) => {
  rememberReturnTo(req, res);
  const rememberMe = req.query.remember === 'true';
  if (rememberMe) {
    req.session.cookie.maxAge = 365 * 24 * 60 * 60 * 1000;
    req.session.rememberMe = true;
  } else {
    req.session.rememberMe = false;
  }
  if (req.session && typeof req.session.save === "function") {
    return req.session.save(() => next());
  }
  next();
}, passport.authenticate("discord"));

router.get("/auth/discord/callback", passport.authenticate("discord", { failureRedirect: "/login?error=discord", keepSessionInfo: true }), async (req, res) => {
  if (req.session.rememberMe) {
    req.session.cookie.maxAge = 365 * 24 * 60 * 60 * 1000;
  }
  if (req.session.linkDiscordId) {
    if (String(req.user.discordId) !== req.session.linkDiscordId) {
      return res.redirect("/dashboard?wrongDiscord=1");
    }
    delete req.session.linkDiscordId;
    return res.redirect("/auth/roblox");
  }
  tryAutoSyncRoles(req.user).catch(() => { });
  syncLinkedRoleMetadata(req.user, req.session).catch(() => { });
  logger.log("[AUTH] " + (req.user.username || req.user.discordUsername) + " (" + req.user.discordId + ") Discord OAuth ile giriş yaptı.", "auth");
  logWebLogin(req.user, req);
  res.redirect(takeReturnTo(req, "/dashboard", res));
});

// Eski, koda gömülü grup yöneticisi girişi kaldırıldı (kullanıcı adı/şifre kaynak kodda açıktı).
// O hesaba ait kalıntıları temizle: grup yöneticisi kayıtları silinir, sahte kullanıcı kilitlenir.
const LEGACY_GROUP_ADMIN_NAMES = ["bugrupyönetimikullaniciadi", "bugrupyonetimikullaniciadi"];
function purgeLegacyGroupAdmin() {
  try {
    const { groupAdmins, users, saveStoreNow } = require("../../models/Store");
    let changed = false;
    for (const name of LEGACY_GROUP_ADMIN_NAMES) {
      if (groupAdmins.findOne({ username: name })) { groupAdmins.remove({ username: name }); changed = true; }
      for (const key of ["username", "discordUsername"]) {
        for (const u of users.find({ [key]: name }) || []) {
          if (u.isGroupAdmin || u.isAuthorized || !u.isBanned) {
            users.update({ _id: u._id }, { isGroupAdmin: false, isAuthorized: false, isBanned: true, banReason: "Eski ortak yönetici hesabı kapatıldı." });
            changed = true;
          }
        }
      }
    }
    if (changed) { saveStoreNow(); console.log("[AUTH] Eski ortak grup yöneticisi hesabı temizlendi."); }
  } catch (err) {
    console.warn("[AUTH] Eski grup yöneticisi temizliği:", err.message);
  }
}
// Store MongoDB'den yüklendikten sonra çalışsın
setTimeout(purgeLegacyGroupAdmin, 30 * 1000).unref();
setTimeout(purgeLegacyGroupAdmin, 3 * 60 * 1000).unref();

// Password-based login endpoint
router.post("/auth/login-password", async (req, res) => {
  const ip = getClientIp(req);
  const brute = checkLoginBruteForce(ip);
  if (!brute.allowed) {
    return res.status(429).json({ error: brute.error });
  }

  const { password, username } = req.body;

  if (!password || password.length !== 6 || !/^\d+$/.test(password)) {
    recordFailedLogin(ip, username);
    return res.status(400).json({ error: "Geçersiz şifre formatı (6 haneli olmalı)" });
  }

  try {
    const user = await User.findOne({ loginPassword: password });

    if (!user) {
      recordFailedLogin(ip, username);
      return res.status(401).json({ error: "Geçersiz şifre" });
    }

    if (user.isBanned) {
      return res.status(403).json({ error: "Hesabınız yasaklandı" });
    }

    // 🔒 YÖNETİCİ & KURUCU HESAP KORUMASI: Şifre ile Admin girişi KESİNLİKLE engellenir!
    if (assertNotAdminForPasswordLogin(user, req)) {
      return res.status(403).json({
        error: "Güvenlik Engeli: Yönetici ve Kurucu hesaplarına şifre ile giriş yapılamaz. Yalnızca resmi Discord OAuth ile iki adımlı doğrulama zorunludur."
      });
    }

    clearFailedLogin(ip);

    // Manüel session kurma
    req.login(user, (err) => {
      if (err) {
        return res.status(500).json({ error: "Oturum açma hatası" });
      }
      res.json({ success: true, message: "Giriş başarılı", user });
    });
  } catch (err) {
    console.error("[auth] Login password error:", err);
    res.status(500).json({ error: "Sunucu hatası" });
  }
});

// Generate or reset password for authenticated user
router.post("/auth/generate-password", async (req, res) => {
  if (!req.user) {
    return res.status(401).json({ error: "Oturum açmanız gerekir" });
  }

  try {
    const password = generatePassword();
    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(404).json({ error: "Kullanıcı bulunamadı" });
    }

    user.loginPassword = password;
    user.passwordCreatedAt = new Date();
    await user.save();
    saveStoreNow();

    res.json({
      success: true,
      message: "Şifre başarıyla oluşturuldu",
      password: password,
      createdAt: new Date()
    });
  } catch (err) {
    console.error("[auth] Generate password error:", err);
    res.status(500).json({ error: "Sunucu hatası" });
  }
});

// --- Custom EkoYıldız Authentication Endpoints ---

router.post("/auth/check-username", async (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    if (!username) return res.status(400).json({ error: "Lütfen kullanıcı adı girin." });

    const user = await User.findOne({
      $or: [
        { discordUsername: new RegExp(`^${username}$`, 'i') },
        { username: new RegExp(`^${username}$`, 'i') },
        { discordId: username }
      ]
    });

    if (!user) {
      return res.json({ success: true, exists: false });
    }

    const hasPassword = !!(user.sitePinPassword || user.loginPassword || user.sitePassword);
    const hasDiscord = !!user.discordId;
    const hasRoblox = !!user.robloxId;

    return res.json({
      success: true,
      exists: true,
      userId: user.discordId || user._id,
      username: user.username || user.discordUsername,
      discordId: user.discordId,
      robloxUsername: user.robloxUsername,
      hasPassword,
      hasDiscord,
      hasRoblox
    });
  } catch (err) {
    console.error("[auth] check-username error:", err);
    res.status(500).json({ error: "Sunucu hatası" });
  }
});

router.post("/auth/login-pin", async (req, res) => {
  const ip = getClientIp(req);
  const brute = checkLoginBruteForce(ip);
  if (!brute.allowed) {
    return res.status(429).json({ error: brute.error });
  }

  try {
    const { username, pin } = req.body;
    if (!username || !pin) {
      recordFailedLogin(ip, username);
      return res.status(400).json({ error: "Kullanıcı adı ve şifre gereklidir." });
    }

    const user = await User.findOne({
      $or: [
        { discordUsername: new RegExp(`^${username}$`, 'i') },
        { username: new RegExp(`^${username}$`, 'i') },
        { discordId: username }
      ]
    });

    if (!user) {
      recordFailedLogin(ip, username);
      return res.status(404).json({ error: "Kullanıcı bulunamadı." });
    }

    if (user.sitePinPassword === pin || user.loginPassword === pin) {
      // 🔒 YÖNETİCİ & KURUCU HESAP KORUMASI: Şifre veya PIN ile Admin girişi KESİNLİKLE engellenir!
      if (assertNotAdminForPasswordLogin(user, req)) {
        return res.status(403).json({
          error: "Güvenlik Engeli: Yönetici ve Kurucu hesaplarına PIN/Şifre ile giriş yapılamaz. Hesabınızın güvenliği için resmi Discord OAuth iki adımlı doğrulama zorunludur."
        });
      }

      clearFailedLogin(ip);

      req.login(user, (err) => {
        if (err) return res.status(500).json({ error: "Oturum açma hatası." });
        const needsPassword = !user.sitePinPassword;
        return res.json({ success: true, redirectUrl: "/dashboard", needsPassword, user });
      });
    } else {
      recordFailedLogin(ip, username);
      return res.status(400).json({ error: "Hatalı şifre veya PIN numarası!" });
    }
  } catch (err) {
    console.error("[auth] login-pin error:", err);
    res.status(500).json({ error: "Sunucu hatası" });
  }
});

// Legacy portal endpoints now share the hardened application DM authentication.
router.post('/auth/send-discord-dm-code', async (req, res, next) => {
  try {
    const data = await applicationDmAuthService.requestCode({
      identifier: req.body?.username,
      session: req.session,
      ip: req.ip
    });
    return res.json({ success: true, message: 'Doğrulama kodu Discord DM ile gönderildi!', targetId: data.targetId, expiresAt: data.expiresAt });
  } catch (error) {
    const status = [400, 403, 409, 429, 503].includes(error?.statusCode) ? error.statusCode : 500;
    return res.status(status).json({ success: false, error: status === 500 ? 'Kod gönderilemedi.' : error.message, code: error.code });
  }
});

router.post('/auth/verify-discord-dm-code', async (req, res, next) => {
  try {
    const result = await applicationDmAuthService.verifyCode({ code: req.body?.code, session: req.session, ip: req.ip });
    return req.login(result.user, (error) => {
      if (error) return res.status(500).json({ success: false, error: 'Giriş başarısız.' });
      return res.json({ success: true, redirectUrl: '/dashboard', needsPassword: !result.user.sitePinPassword, user: result.user });
    });
  } catch (error) {
    const status = [400, 403, 409, 429, 503].includes(error?.statusCode) ? error.statusCode : 500;
    return res.status(status).json({ success: false, error: status === 500 ? 'Giriş tamamlanamadı.' : error.message, code: error.code });
  }
});

router.post("/auth/send-discord-dm-code-legacy-disabled", async (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    if (!username) return res.status(400).json({ error: "Discord kullanıcı adı veya ID gerekli." });
    const discordUser = await resolveDiscordUser(username);

    if (!discordUser) {
      return res.json({ success: false, isNewUser: true, username: username, error: "Discord kullanıcısı bulunamadı." });
    }

    const code = Math.floor(100000 + Math.random() * 900000).toString();
    req.session.dmAuthCode = code;
    req.session.dmAuthTargetId = discordUser.id;

    const { EmbedBuilder } = require('discord.js');
    const embed = new EmbedBuilder()
      .setColor(0xf43f5e)
      .setTitle("🔑 EkoYıldız Site Giriş Kodu")
      .setDescription(`EkoYıldız web sitesine giriş yapmak için doğrulama kodunuz:\n\n# **${code}**\n\nBu kodu kimseyle paylaşmayın. Kod 5 dakika geçerlidir.`)
      .setFooter({ text: "EkoYıldız Güvenlik Doğrulaması" })
      .setTimestamp();

    await discordUser.send({ embeds: [embed] }).catch(() => {
      throw new Error("DM gönderilemedi. Lütfen Discord DM'lerinizi açık konuma getirin.");
    });

    res.json({ success: true, message: "Doğrulama kodu Discord DM ile gönderildi!", targetId: discordUser.id });
  } catch (err) {
    // A closed Discord DM is an expected, recoverable user-side condition.
    // Returning a normal JSON response lets the portal show the explanation
    // without the browser treating the action as a failed network request.
    const message = err.message || "DM gönderilemedi.";
    const isDeliveryProblem = /DM gönderilemedi|Discord botu aktif değil/i.test(message);
    if (isDeliveryProblem) {
      return res.json({
        success: false,
        error: `${message} Discord OAuth ile giriş yapmayı da deneyebilirsin.`
      });
    }
    res.status(500).json({ error: "Kod gönderilirken beklenmeyen bir hata oluştu." });
  }
});

router.post("/auth/verify-discord-dm-code-legacy-disabled", async (req, res) => {
  try {
    const { code } = req.body;
    if (!req.session.dmAuthCode || !req.session.dmAuthTargetId) {
      return res.status(400).json({ error: "Lütfen önce DM kodu talep edin." });
    }

    if (req.session.dmAuthCode !== String(code).trim()) {
      req.session.dmAuthFailCount = (req.session.dmAuthFailCount || 0) + 1;
      if (req.session.dmAuthFailCount >= 3) {
        delete req.session.dmAuthCode;
        delete req.session.dmAuthTargetId;
        delete req.session.dmAuthFailCount;
        return res.status(400).json({ error: "Çok fazla hatalı kod denendi. Güvenliğiniz için kod iptal edildi. Lütfen yeni bir kod isteyin." });
      }
      return res.status(400).json({ error: "Geçersiz veya hatalı doğrulama kodu!" });
    }

    const discordId = req.session.dmAuthTargetId;
    let user = await User.findOne({ discordId });
    if (!user) {
      user = await User.create({ discordId, isAuthorized: true });
    }

    delete req.session.dmAuthCode;
    delete req.session.dmAuthTargetId;

    req.login(user, (err) => {
      if (err) return res.status(500).json({ error: "Giriş başarısız." });
      const needsPassword = !user.sitePinPassword;
      res.json({ success: true, redirectUrl: "/dashboard", needsPassword, user });
    });
  } catch (err) {
    console.error("[auth] verify-discord-dm-code error:", err);
    res.status(500).json({ error: "Sunucu hatası" });
  }
});

router.post("/auth/setup-site-password", async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ error: "Oturum açmanız gerekir." });
    const { pin, pinLength } = req.body;
    const len = Number(pinLength) === 6 ? 6 : 4;

    if (!pin || String(pin).length !== len || !/^\d+$/.test(pin)) {
      return res.status(400).json({ error: `Lütfen ${len} haneli rakamlardan oluşan bir şifre/PIN girin.` });
    }

    const user = await User.findById(req.user._id);
    if (user) {
      user.sitePinPassword = String(pin);
      user.pinLength = len;
      user.loginPassword = String(pin);
      await user.save();
    }

    res.json({ success: true, message: "Site şifreniz başarıyla oluşturuldu!" });
  } catch (err) {
    console.error("[auth] setup-site-password error:", err);
    res.status(500).json({ error: "Sunucu hatası" });
  }
});

router.post("/auth/setup-2fa", async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ error: "Oturum açmanız gerekir." });
    const { method } = req.body;
    const selectedMethod = method === "roblox" ? "roblox" : "discord";

    const user = await User.findById(req.user._id);
    if (user) {
      user.twoFactorEnabled = true;
      user.twoFactorMethod = selectedMethod;
      await user.save();
    }

    res.json({ success: true, message: "2 Aşamalı Doğrulama başarıyla aktif edildi!", method: selectedMethod });
  } catch (err) {
    console.error("[auth] setup-2fa error:", err);
    res.status(500).json({ error: "Sunucu hatası" });
  }
});

router.get("/auth/authorize", (req, res) => {
  const linkDiscordId = req.query.discordId ? String(req.query.discordId) : null;
  if (linkDiscordId) {
    req.session.linkDiscordId = linkDiscordId;
  }

  if (!req.isAuthenticated()) {
    return res.redirect("/auth/discord");
  }

  if (linkDiscordId && req.user && String(req.user.discordId) !== linkDiscordId) {
    return res.redirect("/dashboard?wrongDiscord=1");
  }

  return res.redirect("/auth/roblox");
});

// OTP Store: Map<discordId, { code: string, expiresAt: number }>
const otpStore = new Map();

/**
 * Endpoint to request a login code via Discord DM
 */
router.post("/api/auth/request-code", async (req, res) => {
  const { username } = req.body;
  if (!username) return res.status(400).json({ error: "Kullanıcı adı gereklidir." });

  try {
    const discordUser = await resolveDiscordUser(username);
    if (!discordUser) {
      return res.json({ success: false, isNewUser: true, error: "Discord kullanıcısı bulunamadı." });
    }

    const code = Math.floor(1000 + Math.random() * 9000).toString();
    const expiresAt = Date.now() + 5 * 60 * 1000;
    otpStore.set(discordUser.id, { code, expiresAt });

    try {
      await discordUser.send({
        embeds: [{
          title: "🔑 Sentara Giriş Kodu",
          description: "Bemsentara paneline giriş yapmak için doğrulama kodunuz:\n\n**" + code + "**\n\n*Bu kod 5 dakika boyunca geçerlidir.*",
          color: 0x7c6af7,
          timestamp: new Date().toISOString()
        }]
      });
    } catch (err) {
      return res.status(400).json({ error: "Size DM gönderilemedi! DM'lerinizin açık olduğundan emin olun." });
    }

    logger.log("[AUTH] " + discordUser.id + " ID'li kullanıcı giriş kodu talep etti.", "auth");
    res.json({ success: true, discordId: discordUser.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Interactive Step-by-Step Registration Endpoint
 */
router.post("/api/auth/register-interactive", async (req, res) => {
  try {
    const { username, password, enable2FA, consentVersion } = req.body;
    let targetUsername = String(username || req.session.tempRegUsername || '').trim();

    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(targetUsername)) {
      return res.status(400).json({ error: "Kullanıcı adı 3-32 karakter olmalı; yalnızca harf, rakam, _, . ve - içerebilir." });
    }
    if (!isStrongPassword(password)) {
      return res.status(400).json({ error: "Şifreniz en az 10 karakter olmalı ve en az bir harf ile rakam içermelidir." });
    }
    if (consentVersion !== 'portal-data-v1') {
      return res.status(400).json({ error: "Devam etmek için veri işleme bilgilendirmesini onaylamalısınız." });
    }
    if (await findPortalUser(targetUsername)) {
      return res.status(409).json({ error: "Bu kullanıcı adı zaten kullanımda. Giriş yapmayı deneyin." });
    }

    const user = new User({
      username: targetUsername,
      // Portal hesaplarını üçüncü taraf hesabı doğrulanmış gibi göstermeyiz.
      discordId: `portal_${crypto.randomBytes(12).toString('hex')}`,
      sitePassword: await bcrypt.hash(password, 12),
      passwordCreatedAt: new Date(),
      twoFactorEnabled: !!enable2FA,
      twoFactorMethod: enable2FA ? "discord" : "none",
      registrationConsent: { version: consentVersion, acceptedAt: new Date() },
      isAuthorized: false,
      botVerified: false
    });

    await user.save();
    saveStoreNow();

    req.login(user, (err) => {
      if (err) return res.status(500).json({ error: "Oturum açma hatası." });
      logWebLogin(user, req);
      logger.log(`[AUTH] Yeni hesap oluşturuldu: ${user.username} (${user.discordId})`, "auth");
      return res.json({ success: true, redirectUrl: "/dashboard", message: "Hesabınız başarıyla oluşturuldu!" });
    });
  } catch (err) {
    console.error("[register-interactive] Error:", err.message);
    res.status(500).json({ error: "Hesap oluşturma hatası: " + err.message });
  }
});

/**
 * Endpoint to verify the login code
 */
router.post("/api/auth/verify-code", async (req, res) => {
  const { discordId, code, rememberMe } = req.body;
  if (!discordId || !code) return res.status(400).json({ error: "Eksik bilgi." });

  const record = otpStore.get(discordId);
  if (!record || Date.now() > record.expiresAt) {
    otpStore.delete(discordId);
    return res.status(400).json({ error: "Geçersiz veya süresi dolmuş kod." });
  }

  if (record.code !== String(code).trim()) return res.status(401).json({ error: "Hatalı kod." });
  otpStore.delete(discordId);

  try {
    const discordUser = await resolveDiscordUser(discordId);
    if (!discordUser) return res.status(404).json({ error: "Kullanıcı bilgileri doğrulanamadı." });

    let user = await User.findOne({ discordId });
    if (!user) {
      user = new User({
        discordId: discordUser.id,
        discordUsername: discordUser.username,
        discordAvatar: discordUser.avatar ? "https://cdn.discordapp.com/avatars/" + discordUser.id + "/" + discordUser.avatar + ".png" : "https://cdn.discordapp.com/embed/avatars/0.png"
      });
    } else {
      user.discordUsername = discordUser.username;
      if (discordUser.avatar) user.discordAvatar = "https://cdn.discordapp.com/avatars/" + discordUser.id + "/" + discordUser.avatar + ".png";
    }

    if (user.isBanned) return res.status(403).json({ error: "Hesabınız yasaklandı." });

    await user.save();
    saveStoreNow();

    req.login(user, (err) => {
      if (err) return res.status(500).json({ error: "Oturum açılamadı." });
      if (rememberMe) {
        req.session.cookie.maxAge = 365 * 24 * 60 * 60 * 1000;
      }
      logger.log("[AUTH] " + user.discordUsername + " (" + user.discordId + ") OTP ile giriş yaptı.", "auth");
      logWebLogin(user, req);
      res.json({ success: true, message: "Başarıyla giriş yapıldı!" });
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// NOTE: /api/auth/bot-verify-code is defined once, further below (with our own robot check).
// A duplicate handler used to live here and shadowed it, returning
// "Kullanıcı bulunamadı" for bot users without a website account.

// Custom Password Login
router.post("/api/auth/site-login", async (req, res) => {
  const { username, password, rememberMe } = req.body;
  if (!username || !password) return res.status(400).json({ error: "Kullanıcı adı ve şifre gereklidir." });

  try {
    const user = await findPortalUser(username);
    if (!user || !user.sitePassword) return res.status(401).json({ error: "Bu hesaba ait site şifresi bulunmuyor." });

    if (user.isBanned) return res.status(403).json({ error: "Hesabınız yasaklandı." });

    const match = await bcrypt.compare(password, user.sitePassword);
    if (!match) return res.status(401).json({ error: "Hatalı şifre." });

    req.login(user, (err) => {
      if (err) return res.status(500).json({ error: "Oturum açılamadı." });
      if (rememberMe) {
        req.session.cookie.maxAge = 365 * 24 * 60 * 60 * 1000;
      }
      logger.log("[AUTH] " + (user.discordUsername || username) + " (" + user.discordId + ") Site şifresi ile giriş yaptı.", "auth");
      logWebLogin(user, req);
      res.json({ success: true, message: "Başarıyla giriş yapıldı!" });
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Forgot Password
router.post("/api/auth/forgot-password", async (req, res) => {
  const { username } = req.body;
  if (!username) return res.status(400).json({ error: "Kullanıcı adı gereklidir." });

  try {
    const discordUser = await resolveDiscordUser(username);
    if (!discordUser) return res.status(404).json({ error: "Kullanıcı bulunamadı." });

    const user = await User.findOne({ discordId: discordUser.id });
    if (!user || !user.sitePassword) return res.status(400).json({ error: "Bu hesaba ait oluşturulmuş bir site şifresi bulunmuyor." });

    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = Date.now() + 10 * 60 * 1000;
    otpStore.set(discordUser.id + "_reset", { code, expiresAt });

    const { BASE_URL } = require("../../config");
    // We can also just send the code instead of a link if we don't have a reset page

    try {
      await discordUser.send({
        embeds: [{
          title: "🔐 Sentara Şifre Sıfırlama",
          description: "Şifrenizi sıfırlamak için onay kodunuz:\n\n**" + code + "**\n\n*Bu kod 10 dakika geçerlidir.*",
          color: 0xed4245,
          timestamp: new Date().toISOString()
        }]
      });
    } catch (err) {
      return res.status(400).json({ error: "Size DM gönderilemedi!" });
    }

    logger.log("[AUTH] " + discordUser.id + " şifre sıfırlama talep etti.", "auth");
    res.json({ success: true, message: "Şifre sıfırlama kodu DM kutunuza gönderildi.", discordId: discordUser.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Reset Password
router.post("/api/auth/reset-password", async (req, res) => {
  const { discordId, code, password } = req.body;
  if (!discordId || !code || !password || password.length < 8) return res.status(400).json({ error: "Geçersiz istek veya çok kısa şifre (en az 8 karakter)." });

  const record = otpStore.get(discordId + "_reset");
  if (!record || Date.now() > record.expiresAt || record.code !== String(code).trim()) {
    return res.status(400).json({ error: "Geçersiz veya süresi dolmuş sıfırlama kodu." });
  }

  try {
    const user = await User.findOne({ discordId });
    if (!user) return res.status(404).json({ error: "Kullanıcı bulunamadı." });

    user.sitePassword = await bcrypt.hash(password, 10);
    user.passwordCreatedAt = new Date();
    await user.save();
    saveStoreNow();

    otpStore.delete(discordId + "_reset");
    res.json({ success: true, message: "Şifreniz başarıyla sıfırlandı! Artık yeni şifrenizle giriş yapabilirsiniz." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Set Custom Password (Requires Login)
router.post("/api/auth/set-site-password", async (req, res) => {
  if (!req.user) return res.status(401).json({ error: "Giriş yapmalısınız." });
  const { password } = req.body;
  if (!password || password.length < 8) return res.status(400).json({ error: "Şifre en az 8 karakter olmalıdır." });

  try {
    const user = await User.findById(req.user._id);
    user.sitePassword = await bcrypt.hash(password, 10);
    user.passwordCreatedAt = new Date();
    await user.save();
    saveStoreNow();

    res.json({ success: true, message: "Site şifreniz başarıyla ayarlandı!" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function resolveRobloxAccount(username) {
  const clean = String(username || '').trim();
  if (!/^[A-Za-z0-9_]{3,20}$/.test(clean)) throw new Error('Geçerli bir Roblox kullanıcı adı girin.');
  const response = await axios.post('https://users.roblox.com/v1/usernames/users', {
    usernames: [clean], excludeBannedUsers: false
  }, { timeout: 8000 });
  const account = response.data?.data?.[0];
  if (!account?.id) throw new Error('Roblox hesabı bulunamadı.');
  return { id: String(account.id), username: account.name || clean };
}

function requirePortalLogin(req, res) {
  if (!req.user) {
    res.status(401).json({ error: 'Roblox doğrulaması için önce portalda giriş yapın.' });
    return false;
  }
  return true;
}

// Public profile code verification avoids collecting Roblox credentials. The user
// proves control by placing the one-time code in their public profile bio.
router.post('/api/auth/roblox/profile-code/start', async (req, res) => {
  if (!requirePortalLogin(req, res)) return;
  try {
    const account = await resolveRobloxAccount(req.body.username);
    req.session.robloxProfileVerification = {
      ...account,
      code: `EKO-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      expiresAt: Date.now() + 15 * 60 * 1000
    };
    res.json({ success: true, code: req.session.robloxProfileVerification.code, expiresInMinutes: 15 });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Roblox hesabı doğrulanamadı.' });
  }
});

router.post('/api/auth/roblox/profile-code/verify', async (req, res) => {
  if (!requirePortalLogin(req, res)) return;
  const pending = req.session.robloxProfileVerification;
  if (!pending || pending.expiresAt < Date.now()) return res.status(400).json({ error: 'Doğrulama kodunun süresi doldu. Yeni kod oluşturun.' });
  try {
    const profile = await axios.get(`https://users.roblox.com/v1/users/${encodeURIComponent(pending.id)}`, { timeout: 8000 });
    if (!String(profile.data?.description || '').includes(pending.code)) {
      return res.status(400).json({ error: 'Kod profil açıklamasında bulunamadı. Kaydedip birkaç saniye sonra tekrar deneyin.' });
    }
    const user = await User.findById(req.user._id);
    user.robloxId = pending.id;
    user.robloxUsername = pending.username;
    user.robloxVerifiedAt = new Date();
    user.robloxVerificationMethod = 'profile_code';
    user.isAuthorized = true;
    await user.save();
    saveStoreNow();
    tryAutoSyncRoles(user).catch(() => { });
    delete req.session.robloxProfileVerification;
    res.json({ success: true, message: 'Roblox hesabın doğrulandı.' });
  } catch (err) {
    res.status(502).json({ error: 'Roblox profili şu an kontrol edilemedi. Lütfen tekrar deneyin.' });
  }
});

// Arkadaş isteği doğrulaması server/routes/api.js içinde (bot hesabının çerezi ile) yapılır.

// Roblox bağlama Discord oturumu ister; yoksa önce Discord girişine yönlendir
router.get("/auth/roblox", (req, res, next) => {
  rememberReturnTo(req, res);
  if (!req.user) return res.redirect("/auth/discord");
  const callbackURL =
    typeof passport.resolveRobloxCallbackUrl === "function"
      ? passport.resolveRobloxCallbackUrl(req)
      : undefined;
  return passport.authenticate(
    "roblox",
    callbackURL ? { callbackURL } : undefined
  )(req, res, next);
});

router.get(
  "/auth/roblox/callback",
  (req, res, next) => {
    const callbackURL =
      typeof passport.resolveRobloxCallbackUrl === "function"
        ? passport.resolveRobloxCallbackUrl(req)
        : undefined;
    passport.authenticate(
      "roblox",
      callbackURL ? { callbackURL } : {},
      (err, user, info) => {
      if (err) {
        console.warn("[auth] Roblox authentication failed:", err.message || err);
        return res.redirect("/dashboard?robloxError=true");
      }
      if (!user) {
        return res.redirect("/dashboard");
      }
      req.logIn(user, (loginErr) => {
        if (loginErr) {
          console.error("[auth] Roblox login session setup error:", loginErr);
          return res.redirect("/dashboard");
        }
        return next();
      });
    })(req, res, next);
  },
  async (req, res) => {
    try {
      const returnTo = takeReturnTo(req, null, res);
      // Regenerate session to ensure updated user data is persisted
      req.session.regenerate((err) => {
        if (err) {
          console.error("Session regenerate error:", err);
          return res.redirect("/dashboard?robloxError=true");
        }

        // Re-establish user in regenerated session
        if (req.user) {
          req.login(req.user, async (err) => {
            if (err) {
              console.error("Login error:", err);
              return res.redirect("/dashboard?robloxError=true");
            }
            const User = require("../../models/User");
            const fresh = await User.findOne({ discordId: String(req.user.discordId) });
            if (fresh) {
              req.user = fresh;
              req.session.passport.user = fresh._id;
            }
            tryAutoSyncRoles(req.user).catch(() => { });

            try {
              await syncLinkedRoleMetadata(req.user, req.session);
            } catch (err) {
              console.warn("[auth] Roblox role connection sync failed:", err.message);
            }

            res.redirect(returnTo || "/dashboard?robloxLinked=true");
          });
        } else {
          res.redirect("/dashboard?robloxError=true");
        }
      });
    } catch (err) {
      console.error("Roblox callback error:", err);
      res.redirect("/dashboard?robloxError=true");
    }
  }
);

router.get("/logout", (req, res) => {
  req.logout((err) => {
    if (err) return res.status(500).send(err);
    res.clearCookie("__ekoyildiz_recovery", { path: "/" });
    res.redirect("/");
  });
});

// Roblox bağlantısını kaldır
router.get("/auth/roblox/unlink", async (req, res) => {
  if (!req.user) return res.redirect("/login");
  try {
    const User = require("../../models/User");
    const { saveStoreNow } = require("../../models/Store");
    const user = await User.findById(req.user._id);
    if (user) {
      user.robloxId = null;
      user.robloxUsername = null;
      user.isAuthorized = false;
      user.robloxUnlinkedAt = new Date().toISOString(); // MongoDB'de bilerek silmeye izin verir
      await user.save();
      saveStoreNow();
      // Oturumu güncelle
      req.user = user;
    }
    res.redirect("/settings?robloxUnlinked=true");
  } catch (err) {
    console.error("Roblox unlink error:", err);
    res.redirect("/dashboard?error=1");
  }
});

// Generate Bot Verification PIN
router.post("/api/auth/generate-pin", async (req, res) => {
  if (!req.user) return res.status(401).json({ error: "Giriş yapmalısınız." });
  try {
    const user = await User.findOne({ discordId: req.user.discordId });
    if (!user) return res.status(404).json({ error: "Kullanıcı bulunamadı." });

    // Always generate a new 4-digit code if they aren't verified yet
    if (user.botVerified) {
      return res.status(400).json({ error: "Zaten botu doğruladınız." });
    }

    const pin = Math.floor(1000 + Math.random() * 9000).toString();
    user.botPin = pin;
    await saveStoreNow(); // Ensure it saves

    res.json({ success: true, pin });
  } catch (err) {
    res.status(500).json({ error: "Sunucu hatası." });
  }
});

// ── OAuth Verification System ──

// Request verification - generates a code and sends OAuth link to Discord
router.post("/api/auth/verify-request", async (req, res) => {
  if (!req.user) return res.status(401).json({ error: "Giriş yapmalısınız." });

  try {
    const VerificationCode = require("../../models/VerificationCode");
    const user = await User.findOne({ discordId: req.user.discordId });

    if (!user) {
      return res.status(404).json({ error: "Kullanıcı bulunamadı." });
    }

    if (user.botVerified) {
      return res.status(400).json({ error: "Zaten botu doğruladınız." });
    }

    // Create verification code
    const code = VerificationCode.create(req.user.discordId);
    const { BASE_URL } = require("../../config");

    // Send Discord DM with verification link
    const { getDiscordClient } = require("../../bot/discordClient");
    const client = getDiscordClient();

    if (!client || !client.isReady()) {
      return res.status(500).json({ error: "Discord botu aktif değil." });
    }

    const discordUser = await client.users.fetch(req.user.discordId).catch(() => null);
    if (!discordUser) {
      return res.status(404).json({ error: "Discord hesabınıza erişilemedi." });
    }

    const verifyUrl = `${BASE_URL || 'https://eko.hs.vc'}/verify?code=${code}`;

    const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require("discord.js");
    const button = new ButtonBuilder()
      .setLabel("🔐 Doğrulamak İçin Tıkla")
      .setStyle(ButtonStyle.Link)
      .setURL(verifyUrl);

    const row = new ActionRowBuilder().addComponents(button);

    const embed = new EmbedBuilder()
      .setTitle("🔐 Discord Doğrulaması Gerekli")
      .setDescription(
        `Sentara botunu kullanmak için hesabınızı doğrulamanız gerekir.\n\n` +
        `**Doğrulama Kodu:** \`${code}\`\n\n` +
        `Aşağıdaki butona tıklayarak veya kodu bot komutunda kullanarak doğrulamanızı yapabilirsiniz.\n\n` +
        `_Bu kod 30 dakika boyunca geçerlidir._`
      )
      .setColor(0x7c6af7)
      .setFooter({ text: "Sentara Doğrulama Sistemi" })
      .setTimestamp();

    await discordUser.send({ embeds: [embed], components: [row] });

    res.json({
      success: true,
      message: "Doğrulama linki Discord DM'inize gönderildi!",
      code: code,
      expiresIn: 30 * 60 * 1000 // 30 minutes in ms
    });
  } catch (err) {
    console.error("[verify-request]", err);
    res.status(500).json({ error: err.message || "Sunucu hatası." });
  }
});

// ── Bot Doğrulama (web) ────────────────────────────────────────────────────
// Kodları normalize et: büyük harf, yalnızca harf/rakam.
function normalizeVerifyCode(raw) {
  return String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}

async function fetchDiscordProfile(discordId) {
  try {
    const { getDiscordClient } = require("../../bot/discordClient");
    const client = getDiscordClient();
    if (!client || !client.isReady()) {
      // Bu kopya Discord'a bağlı değil: profili REST ile al (DM gönderilemez).
      const token = require("../../config").TOKEN || process.env.TOKEN;
      if (!token || !/^\d{5,22}$/.test(String(discordId))) return null;
      const r = await fetch(`https://discord.com/api/v10/users/${discordId}`, { headers: { Authorization: `Bot ${token}` }, signal: AbortSignal.timeout(5000) }).catch(() => null);
      if (!r || !r.ok) return null;
      const d = await r.json().catch(() => null);
      if (!d) return null;
      return {
        user: null,
        username: d.username,
        displayName: d.global_name || d.username,
        avatar: d.avatar ? `https://cdn.discordapp.com/avatars/${d.id}/${d.avatar}.png?size=128` : null,
      };
    }
    const u = await client.users.fetch(discordId).catch(() => null);
    if (!u) return null;
    return {
      user: u,
      username: u.username,
      displayName: u.globalName || u.username,
      avatar: u.displayAvatarURL ? u.displayAvatarURL({ size: 128, extension: "png" }) : null,
    };
  } catch (_) {
    return null;
  }
}

// reCAPTCHA doğrulaması. Google'a ulaşılamazsa kullanıcıyı kilitlememek için isteği geçirir
// (kod/link zaten kişiye özel Discord DM'inden geliyor).
async function verifyRecaptcha(captchaToken, req) {
  const axios = require("axios");
  try {
    const params = new URLSearchParams({
      secret: RECAPTCHA_SECRET_KEY || "6LeNZYQtAAAAAFFgURxsR8kugaDSdqkz0HudOqiD",
      response: String(captchaToken),
    });
    const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.ip;
    if (ip) params.append("remoteip", ip);
    const r = await axios.post("https://www.google.com/recaptcha/api/siteverify", params.toString(), {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      timeout: 8000,
    });
    if (!r?.data?.success) console.warn("[recaptcha] reddedildi:", r?.data?.["error-codes"]);
    return !!r?.data?.success;
  } catch (netErr) {
    console.warn("[recaptcha] servise ulaşılamadı, istek geçirildi:", netErr.message);
    return true;
  }
}

// ── Honeypot: kendi yasağını kaldırma ──────────────────────────────────────
function honeypotQuery(src) {
  return { u: String(src?.u || ""), i: String(src?.i || ""), s: String(src?.s || "") };
}

// Kendi "Ben robot değilim" doğrulamamız (proof-of-work). Google anahtarı/alan adı gerektirmez,
// dış servise bağlı olmadığı için "geçersiz alan" gibi hatalar çıkmaz.
const HP_CAPTCHA_BITS = 14;            // ~16 bin deneme: tarayıcıda < 1 sn
const HP_CAPTCHA_TTL = 10 * 60 * 1000;
const hpCaptchaUsed = new Map();       // tek kullanımlık: challenge -> son geçerlilik
function hpCaptchaSign(c, t) {
  const secret = String(require("../../config").SESSION_SECRET || "sentara-honeypot");
  return require("crypto").createHmac("sha256", secret).update(`hp-captcha:${c}:${t}`).digest("hex").slice(0, 32);
}
function hpCaptchaVerify(cap) {
  const { c, t, s, n } = cap || {};
  if (!/^[0-9a-f]{32}$/.test(String(c)) || !/^\d{1,15}$/.test(String(t)) || !/^[0-9a-f]{32}$/.test(String(s)) || !/^\d{1,12}$/.test(String(n))) return false;
  if (hpCaptchaSign(c, t) !== s) return false;
  const now = Date.now();
  if (now - Number(t) > HP_CAPTCHA_TTL || Number(t) > now + 60000) return false;
  for (const [k, exp] of hpCaptchaUsed) if (exp < now) hpCaptchaUsed.delete(k);
  if (hpCaptchaUsed.has(c)) return false;
  const h = require("crypto").createHash("sha256").update(`${c}:${n}`).digest();
  if ((h.readUInt32BE(0) >>> (32 - HP_CAPTCHA_BITS)) !== 0) return false;
  hpCaptchaUsed.set(c, now + HP_CAPTCHA_TTL);
  return true;
}

router.get("/api/honeypot/captcha", (req, res) => {
  const c = require("crypto").randomBytes(16).toString("hex");
  const t = String(Date.now());
  res.set("Cache-Control", "no-store");
  res.json({ c, t, s: hpCaptchaSign(c, t), d: HP_CAPTCHA_BITS });
});

router.get("/honeypot/unban", (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.send(renderBotVerifyPage({ code: "", siteKey: "", mode: "unban", unban: honeypotQuery(req.query) }));
});

router.get("/api/honeypot/unban-info", async (req, res) => {
  try {
    const { getDiscordClient } = require("../../bot/discordClient");
    const client = getDiscordClient();
    if (!client || !client.isReady()) return res.status(503).json({ valid: false, error: "Bot şu an hazır değil. Biraz sonra tekrar dene." });
    const info = await require("../../bot/services/tmtHoneypotService").getUnbanInfo(client, honeypotQuery(req.query));
    res.json(info);
  } catch (err) {
    console.error("[honeypot-unban-info]", err);
    res.status(500).json({ valid: false, error: "Sunucu hatası." });
  }
});

router.post("/api/honeypot/unban", async (req, res) => {
  // Google reCAPTCHA yerine kendi doğrulamamız + kuralların kabulü.
  if (req.body?.accepted !== true) return res.status(400).json({ error: "Devam etmek için kuralları kabul etmelisin." });
  if (!hpCaptchaVerify(req.body?.captcha)) {
    return res.status(400).json({ error: "Robot doğrulaması geçersiz ya da süresi dolmuş. Kutucuğu tekrar işaretle.", captchaFailed: true });
  }
  try {
    const { getDiscordClient } = require("../../bot/discordClient");
    const client = getDiscordClient();
    if (!client || !client.isReady()) return res.status(503).json({ error: "Bot şu an hazır değil. Biraz sonra tekrar dene." });
    const result = await require("../../bot/services/tmtHoneypotService").selfUnban(client, honeypotQuery(req.body));
    if (!result.ok) return res.status(400).json({ error: result.error });
    logger.log(`[HONEYPOT] ${req.body.u} kuralları kabul edip yasağını kaldırdı.`, "auth");
    res.json({
      success: true,
      message: result.alreadyUnbanned ? "Yasağın zaten kaldırılmış." : "Yasağın kaldırıldı.",
      inviteUrl: result.inviteUrl,
      guildName: result.guildName,
    });
  } catch (err) {
    console.error("[honeypot-unban]", err);
    res.status(500).json({ error: "Beklenmeyen bir hata oluştu. Lütfen tekrar deneyin." });
  }
});

// Bot süreci bu kopyada mı? (Kullanıcı kayıtları bu süreçteki Store'da.) isReady()'ye bakmıyoruz:
// Discord bağlantısı yeniden kurulurken isReady() false kalabiliyor ve doğrulamalar hiç işlenmiyordu.
function botIsHere() {
  try {
    const client = require("../../bot/discordClient").getDiscordClient();
    return !!client;
  } catch (_) {
    return false;
  }
}

/** Kullanıcıyı bot için doğrulanmış yap; ilk kez doğrulandıysa DM gönder. */
async function applyBotVerification(discordId, { notify = true } = {}) {
  const profile = await fetchDiscordProfile(discordId);
  const avatarUrl = profile?.avatar || "https://cdn.discordapp.com/embed/avatars/0.png";
  let user = await User.findOne({ discordId });
  const alreadyVerified = !!user?.botVerified;
  if (!user) {
    user = new User({
      discordId,
      discordUsername: profile?.username || null,
      discordAvatar: avatarUrl,
      botVerified: true,
      botVerifiedAt: new Date(),
    });
  } else {
    user.botVerified = true;
    if (!user.botVerifiedAt) user.botVerifiedAt = new Date();
    if (profile?.username && !user.discordUsername) user.discordUsername = profile.username;
    if (profile?.avatar && !user.discordAvatar) user.discordAvatar = avatarUrl;
  }
  await user.save();
  saveStoreNow();

  if (notify && profile?.user && !alreadyVerified) {
    const { EmbedBuilder } = require("discord.js");
    const confirmEmbed = new EmbedBuilder()
      .setTitle("✅ Doğrulama Başarılı")
      .setDescription("Hesabın doğrulandı. Artık Sentara'nın tüm komutlarını kullanabilirsin.")
      .setColor(0x2ecc71)
      .setFooter({ text: "Sentara" })
      .setTimestamp();
    profile.user.send({ embeds: [confirmEmbed] }).catch(() => { });
  }
  return profile;
}

// Başka kopyada (Discord'a bağlı olmayan) onaylanan kodları burada işle.
let pendingVerifyBusy = false;
setInterval(async () => {
  if (pendingVerifyBusy || !botIsHere()) return;
  pendingVerifyBusy = true;
  try {
    const VerificationCode = require("../../models/VerificationCode");
    const list = await VerificationCode.claimPending();
    for (const rec of list) {
      await applyBotVerification(rec.discordId).catch((err) => console.error("[bot-verify-apply]", err.message));
      logger.log(`[AUTH] ${rec.discordId} bot doğrulaması (diğer kopyadan) işlendi.`, "auth");
    }
  } catch (err) {
    console.error("[bot-verify-apply]", err.message);
  } finally {
    pendingVerifyBusy = false;
  }
}, 3000).unref?.();

// Kod hakkında bilgi (sayfada "Merhaba, X" göstermek için)
router.get("/api/auth/bot-verify-info", async (req, res) => {
  const code = normalizeVerifyCode(req.query.code);
  if (!code) return res.status(400).json({ valid: false, error: "Doğrulama kodu eksik." });
  try {
    const VerificationCode = require("../../models/VerificationCode");
    const record = await VerificationCode.findOne({ code });
    if (!record) return res.json({ valid: false, error: "Bu kodun süresi dolmuş veya geçersiz. Discord'da herhangi bir komut kullanarak yeni bir kod alabilirsin." });
    const profile = await fetchDiscordProfile(record.discordId);
    const existing = await User.findOne({ discordId: record.discordId });
    res.json({
      valid: true,
      alreadyVerified: !!(record.verified || existing?.botVerified),
      displayName: profile?.displayName || null,
      username: profile?.username || null,
      avatar: profile?.avatar || null,
      expiresAt: record.expiresAt,
    });
  } catch (err) {
    console.error("[bot-verify-info]", err);
    res.status(500).json({ valid: false, error: "Sunucu hatası." });
  }
});

// Doğrulama kodunu onayla — linke tıklanınca veya kod elle girilince çağrılır
router.post("/api/auth/bot-verify-code", async (req, res) => {
  const code = normalizeVerifyCode(req.body?.code);
  if (!code) return res.status(400).json({ error: "Doğrulama kodu gereklidir." });
  if (!hpCaptchaVerify(req.body?.captcha)) {
    return res.status(400).json({ error: "Robot doğrulaması geçersiz ya da süresi dolmuş. Kutucuğu tekrar işaretle.", captchaFailed: true });
  }

  try {

    const VerificationCode = require("../../models/VerificationCode");
    const record = await VerificationCode.findOne({ code });
    if (!record) {
      return res.status(400).json({ error: "Bu kodun süresi dolmuş veya geçersiz. Discord'da herhangi bir komut kullanarak yeni bir kod alabilirsin.", expired: true });
    }

    const wasVerifiedBefore = record.verified;
    let profile = null;
    if (botIsHere()) {
      profile = await applyBotVerification(record.discordId, { notify: !wasVerifiedBefore });
      await VerificationCode.verify(code);
    } else {
      // Discord'a bağlı kopya bu değil: kullanıcı kaydını o kopya işlesin (birkaç saniye içinde).
      await VerificationCode.verify(code, { pendingApply: !wasVerifiedBefore });
    }

    logger.log(`[AUTH] ${profile?.username || record.discordId} bot doğrulamasını tamamladı.`, "auth");

    res.json({
      success: true,
      message: "Doğrulama tamamlandı. Artık botu kullanabilirsin.",
      displayName: profile?.displayName || null,
    });
  } catch (err) {
    console.error("[bot-verify-code]", err);
    res.status(500).json({ error: "Beklenmeyen bir hata oluştu. Lütfen tekrar deneyin." });
  }
});

// Doğrulama sayfası
router.get("/verify", (req, res) => {
  const code = normalizeVerifyCode(req.query.code);
  res.set("Cache-Control", "no-store");
  return res.send(renderBotVerifyPage({ code, siteKey: "" }));
});

function renderBotVerifyPage({ code, siteKey, mode = "verify", unban = null }) {
  return `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#08080f">
<meta name="robots" content="noindex">
<title>Hesap Doğrulama · Sentara</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
  :root{
    --bg:#08080f; --surface:#0f0f1a; --surface-2:#151524; --line:rgba(255,255,255,.07); --line-2:rgba(255,255,255,.12);
    --text:#ececf4; --muted:#8a8aa3; --dim:#5d5d75;
    --brand:#8b7bff; --brand-2:#6d5dfc; --ok:#2fd18b; --err:#ff6b81;
  }
  *{box-sizing:border-box;margin:0;padding:0}
  html,body{height:100%}
  body{
    background:var(--bg); color:var(--text);
    font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
    -webkit-font-smoothing:antialiased; font-feature-settings:"cv11","ss01";
    min-height:100vh; min-height:100dvh; display:flex; flex-direction:column;
    background-image:
      radial-gradient(900px 500px at 50% -10%, rgba(109,93,252,.18), transparent 60%),
      linear-gradient(rgba(255,255,255,.018) 1px, transparent 1px),
      linear-gradient(90deg, rgba(255,255,255,.018) 1px, transparent 1px);
    background-size:auto, 44px 44px, 44px 44px;
  }
  header{display:flex;align-items:center;justify-content:space-between;padding:20px 24px;max-width:1100px;width:100%;margin:0 auto}
  .brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:17px;letter-spacing:-.2px;color:var(--text);text-decoration:none}
  .brand-mark{width:28px;height:28px;border-radius:8px;background:linear-gradient(135deg,var(--brand),var(--brand-2));display:grid;place-items:center;box-shadow:0 4px 16px rgba(109,93,252,.35)}
  .secure{display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--muted)}
  main{flex:1;display:flex;align-items:center;justify-content:center;padding:12px 16px 40px}
  .card{
    width:100%;max-width:420px;background:linear-gradient(180deg,var(--surface-2),var(--surface));
    border:1px solid var(--line);border-radius:20px;padding:28px 24px 24px;
    box-shadow:0 30px 80px -20px rgba(0,0,0,.6), inset 0 1px 0 rgba(255,255,255,.04);
    animation:rise .5s cubic-bezier(.2,.8,.2,1) both;
  }
  @keyframes rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
  .steps{display:flex;gap:6px;margin-bottom:24px}
  .steps span{flex:1;height:3px;border-radius:3px;background:var(--line-2);transition:background .4s}
  .steps span.on{background:linear-gradient(90deg,var(--brand),var(--brand-2))}
  .who{display:flex;align-items:center;gap:12px;padding:12px;border:1px solid var(--line);border-radius:14px;background:rgba(255,255,255,.02);margin-bottom:22px;min-height:66px}
  .avatar{width:42px;height:42px;border-radius:50%;background:var(--surface-2) center/cover no-repeat;border:1px solid var(--line-2);flex-shrink:0;position:relative}
  .avatar::after{content:"";position:absolute;right:-1px;bottom:-1px;width:12px;height:12px;border-radius:50%;background:var(--ok);border:2px solid var(--surface)}
  .who-text{min-width:0;flex:1}
  .who-name{font-weight:600;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .who-sub{font-size:12.5px;color:var(--muted);margin-top:2px}
  .code-chip{font:600 12.5px ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:1.5px;padding:6px 9px;border-radius:8px;background:rgba(139,123,255,.12);color:#c4bbff;border:1px solid rgba(139,123,255,.25)}
  .skeleton{background:linear-gradient(90deg,rgba(255,255,255,.04),rgba(255,255,255,.09),rgba(255,255,255,.04));background-size:200% 100%;animation:sh 1.2s infinite;border-radius:6px}
  @keyframes sh{to{background-position:-200% 0}}
  h1{font-size:21px;font-weight:700;letter-spacing:-.4px;margin-bottom:6px}
  .lead{color:var(--muted);font-size:14px;line-height:1.55;margin-bottom:22px}
  .field{margin-bottom:18px;display:none}
  .field label{display:block;font-size:12.5px;color:var(--muted);margin-bottom:8px;font-weight:500}
  .field input{width:100%;height:50px;border-radius:12px;border:1px solid var(--line-2);background:rgba(0,0,0,.25);color:var(--text);
    font:600 18px ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:6px;text-align:center;text-transform:uppercase;outline:none;transition:border .2s, box-shadow .2s}
  .field input:focus{border-color:var(--brand);box-shadow:0 0 0 4px rgba(139,123,255,.15)}
  .captcha-wrap{display:flex;justify-content:center;margin-bottom:18px;min-height:78px}
  .captcha-box{transform-origin:center top}
  .btn{width:100%;height:50px;border:0;border-radius:12px;cursor:pointer;color:#fff;font:600 15px Inter,system-ui,sans-serif;
    background:linear-gradient(180deg,#8f80ff,#6d5dfc);box-shadow:0 8px 24px -6px rgba(109,93,252,.55), inset 0 1px 0 rgba(255,255,255,.2);
    display:flex;align-items:center;justify-content:center;gap:10px;transition:transform .15s, filter .2s, opacity .2s}
  .btn:hover{filter:brightness(1.08)}
  .btn:active{transform:scale(.985)}
  .btn:disabled{opacity:.55;cursor:not-allowed;filter:none;transform:none}
  .btn.ghost{background:transparent;border:1px solid var(--line-2);box-shadow:none;color:var(--text)}
  .spin{width:18px;height:18px;border-radius:50%;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;animation:rot .7s linear infinite;display:none}
  .btn.loading .spin{display:block}
  @keyframes rot{to{transform:rotate(360deg)}}
  .hint{font-size:12.5px;color:var(--dim);text-align:center;margin-top:14px;line-height:1.5}
  .alert{display:none;margin-top:14px;padding:12px 14px;border-radius:12px;font-size:13.5px;line-height:1.5;align-items:flex-start;gap:10px}
  .alert.show{display:flex;animation:rise .25s ease both}
  .alert.err{background:rgba(255,107,129,.08);border:1px solid rgba(255,107,129,.22);color:#ffb3bf}
  .alert svg{flex-shrink:0;margin-top:2px}
  .done{display:none;text-align:center;padding:8px 0 4px}
  .done.show{display:block;animation:rise .45s cubic-bezier(.2,.8,.2,1) both}
  .check{width:76px;height:76px;margin:6px auto 18px;border-radius:50%;background:rgba(47,209,139,.1);border:1px solid rgba(47,209,139,.3);display:grid;place-items:center;box-shadow:0 0 0 10px rgba(47,209,139,.04)}
  .check path{stroke-dasharray:40;stroke-dashoffset:40;animation:draw .5s .15s ease forwards}
  @keyframes draw{to{stroke-dashoffset:0}}
  .done h1{margin-bottom:8px}
  .done .lead{margin-bottom:22px}
  .done .actions{display:grid;gap:10px}
  .rules{display:none;margin-bottom:18px;padding:14px;border-radius:14px;border:1px solid rgba(255,107,129,.22);background:rgba(255,107,129,.06)}
  .rules ul{list-style:none;display:grid;gap:10px;margin-bottom:14px}
  .rules li{font-size:13.5px;line-height:1.5;color:var(--text);padding-left:22px;position:relative}
  .rules li::before{content:"!";position:absolute;left:0;top:1px;width:16px;height:16px;border-radius:50%;background:rgba(255,107,129,.18);color:#ffb3bf;font:700 11px/16px Inter,sans-serif;text-align:center}
  .rules label{display:flex;gap:10px;align-items:flex-start;font-size:13.5px;line-height:1.45;cursor:pointer;color:var(--text);font-weight:600}
  .rules input{width:18px;height:18px;margin-top:1px;accent-color:var(--brand);flex-shrink:0}
  .sc{display:none;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px;padding:14px 16px;border-radius:12px;
    background:#f9f9f9;border:1px solid #d3d3d3;color:#222;box-shadow:0 1px 3px rgba(0,0,0,.25);cursor:pointer;user-select:none;-webkit-tap-highlight-color:transparent}
  .sc-left{display:flex;align-items:center;gap:12px;font-size:14.5px;font-weight:500}
  .sc-box{width:28px;height:28px;border:2px solid #c1c1c1;border-radius:3px;background:#fff;display:grid;place-items:center;flex-shrink:0;transition:border-color .2s}
  .sc:hover .sc-box{border-color:#b2b2b2}
  .sc-spin{width:22px;height:22px;border-radius:50%;border:3px solid #4d90fe;border-right-color:transparent;animation:rot .7s linear infinite;display:none}
  .sc-tick{display:none}
  .sc.busy .sc-box{border-color:transparent;background:transparent}
  .sc.busy .sc-spin{display:block}
  .sc.ok{cursor:default}
  .sc.ok .sc-box{border-color:transparent;background:transparent}
  .sc.ok .sc-tick{display:block}
  .sc-right{display:flex;flex-direction:column;align-items:center;gap:2px;font-size:9.5px;color:#555;text-align:center;line-height:1.2}
  footer{text-align:center;color:var(--dim);font-size:12px;padding:0 16px 22px}
  footer a{color:var(--muted);text-decoration:none}
  @media (max-width:380px){ .card{padding:22px 16px 18px;border-radius:18px} header{padding:16px} }
</style>
</head>
<body>
<header>
  <a class="brand" href="/"><span class="brand-mark"><svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-4z" fill="#fff"/></svg></span>sentara</a>
  <span class="secure"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/></svg>Güvenli bağlantı</span>
</header>

<main>
  <div class="card" id="card">
    <div class="steps"><span class="on"></span><span id="st2"></span><span id="st3"></span></div>

    <section id="form-view">
      <div class="who" id="who">
        <div class="avatar skeleton" id="av"></div>
        <div class="who-text">
          <div class="who-name" id="who-name"><span class="skeleton" style="display:inline-block;width:120px;height:14px"></span></div>
          <div class="who-sub" id="who-sub">Discord hesabı</div>
        </div>
        <span class="code-chip" id="chip" style="display:none"></span>
      </div>

      <h1 id="form-title">Hesabını doğrula</h1>
      <p class="lead" id="lead">Tek adım kaldı. Kutucuğu işaretle, doğrulama otomatik tamamlansın.</p>

      <div class="field" id="code-field">
        <label for="code">Doğrulama kodu</label>
        <input id="code" inputmode="text" autocomplete="one-time-code" maxlength="8" placeholder="······" spellcheck="false">
      </div>

      <div class="rules" id="rules">
        <ul>
          <li>Tuzak (honeypot) kanalına <b>bir daha mesaj yazmayacağım</b>.</li>
          <li>NSFW ve benzeri botlara, ne olduğunu bilmeden <b>hesabımda yetki/erişim izni vermeyeceğim</b> (şüpheli "Yetkilendir" ekranlarını onaylamayacağım).</li>
          <li>Hesabım tekrar ele geçirilip reklam/spam atarsa, <b>2. seferde kalıcı olarak yasaklanacağımı</b> ve bu sayfanın bir daha açılmayacağını biliyorum.</li>
        </ul>
        <label><input type="checkbox" id="accept"> Okudum, kabul ediyorum.</label>
      </div>

      <div class="sc" id="sc" role="checkbox" aria-checked="false" tabindex="0">
        <div class="sc-left">
          <div class="sc-box"><div class="sc-spin"></div><svg class="sc-tick" width="28" height="28" viewBox="0 0 24 24" fill="none"><path d="M4.5 12.5l5 5L20 6.5" stroke="#009e55" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
          <span id="sc-text">Ben robot değilim</span>
        </div>
        <div class="sc-right">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none"><path d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-4z" fill="#6d5dfc"/><path d="M8.5 12.2l2.4 2.4 4.6-4.8" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
          <span>Sentara<br>Doğrulama</span>
        </div>
      </div>


      <button class="btn" id="btn" type="button" disabled><span class="spin"></span><span id="btn-text">Doğrula</span></button>

      <div class="alert err" id="alert" role="alert">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><path d="M12 8v5M12 16h.01"/></svg>
        <span id="alert-text"></span>
      </div>
      <p class="hint" id="hint">Kod 30 dakika geçerlidir · Discord'da herhangi bir komut kullanarak yeni kod alabilirsin.</p>
    </section>

    <section class="done" id="done-view">
      <div class="check"><svg width="34" height="34" viewBox="0 0 24 24" fill="none"><path d="M5 12.5l4.5 4.5L19 7.5" stroke="#2fd18b" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
      <h1 id="done-title">Doğrulama tamamlandı</h1>
      <p class="lead" id="done-lead">Hesabın aktif. Discord'a dönüp komutlarını hemen kullanmaya başlayabilirsin.</p>
      <div class="actions">
        <a class="btn" id="done-primary" href="https://discord.com/channels/@me" style="text-decoration:none">Discord'a dön</a>
        <a class="btn ghost" id="done-secondary" href="/" style="text-decoration:none">Sentara paneline git</a>
      </div>
    </section>
  </div>
</main>

<footer>© Sentara · Korunan sayfa</footer>

<script>
(function(){
  var INITIAL_CODE = ${JSON.stringify(code)};
  var MODE = ${JSON.stringify(mode)};
  var UNBAN = ${JSON.stringify(unban || {}).replace(/</g, "\\u003c")};
  var IS_UNBAN = MODE === 'unban';
  var $ = function(id){ return document.getElementById(id); };
  var codeInput = $('code'), btn = $('btn'), btnText = $('btn-text');
  var busy = false;

  function currentCode(){ return IS_UNBAN ? 'UNBAN' : (INITIAL_CODE || codeInput.value).toUpperCase().replace(/[^A-Z0-9]/g,''); }
  function showError(t){ $('alert-text').textContent = t; $('alert').classList.add('show'); }
  function clearError(){ $('alert').classList.remove('show'); }
  var accepted = false, sc = null;
  function refreshBtn(){ btn.disabled = busy || !sc || (IS_UNBAN && !accepted) || currentCode().length < 4; }

  // ── Kendi "Ben robot değilim" doğrulamamız (dış servis yok, hata vermez) ──
  function sha256w0(str){
    var K = [], H = [], p = 2, n = 0, i, j;
    function frac(x){ return ((x - Math.floor(x)) * 4294967296) | 0; }
    while (n < 64) { var isP = true; for (j = 2; j * j <= p; j++) if (p % j === 0) { isP = false; break; }
      if (isP) { if (n < 8) H[n] = frac(Math.pow(p, 1/2)); K[n] = frac(Math.cbrt(p)); n++; } p++; }
    var b = []; for (i = 0; i < str.length; i++) b.push(str.charCodeAt(i) & 255);
    var bits = b.length * 8; b.push(128); while (b.length % 64 !== 56) b.push(0);
    b.push(0, 0, 0, 0, (bits >>> 24) & 255, (bits >>> 16) & 255, (bits >>> 8) & 255, bits & 255);
    function r(x, k){ return (x >>> k) | (x << (32 - k)); }
    var W = [];
    for (var o = 0; o < b.length; o += 64) {
      for (i = 0; i < 16; i++) W[i] = (b[o+4*i] << 24) | (b[o+4*i+1] << 16) | (b[o+4*i+2] << 8) | b[o+4*i+3];
      for (i = 16; i < 64; i++) {
        var x = W[i-15], y = W[i-2];
        W[i] = (W[i-16] + (r(x,7) ^ r(x,18) ^ (x >>> 3)) + W[i-7] + (r(y,17) ^ r(y,19) ^ (y >>> 10))) | 0;
      }
      var a=H[0], c1=H[1], c2=H[2], d=H[3], e=H[4], f=H[5], g=H[6], h=H[7];
      for (i = 0; i < 64; i++) {
        var t1 = (h + (r(e,6) ^ r(e,11) ^ r(e,25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
        var t2 = ((r(a,2) ^ r(a,13) ^ r(a,22)) + ((a & c1) ^ (a & c2) ^ (c1 & c2))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c2; c2 = c1; c1 = a; a = (t1 + t2) | 0;
      }
      H[0]=(H[0]+a)|0; H[1]=(H[1]+c1)|0; H[2]=(H[2]+c2)|0; H[3]=(H[3]+d)|0; H[4]=(H[4]+e)|0; H[5]=(H[5]+f)|0; H[6]=(H[6]+g)|0; H[7]=(H[7]+h)|0;
    }
    return H[0] >>> 0;
  }
  window.__sha256w0 = sha256w0;
  var scBusy = false;
  function scReset(){ sc = null; var el = $('sc'); if (el) { el.classList.remove('ok','busy'); el.setAttribute('aria-checked','false'); } }
  function getChallenge(tries){
    return fetch('/api/honeypot/captcha', { cache: 'no-store', credentials: 'same-origin' })
      .then(function(r){ return r.json(); })
      .then(function(ch){ if (!ch || !ch.c || !ch.s || !ch.d) throw new Error('bad'); return ch; })
      .catch(function(err){
        if (tries > 0) return new Promise(function(res){ setTimeout(res, 1000); }).then(function(){ return getChallenge(tries - 1); });
        throw err;
      });
  }
  function scStart(){
    if (scBusy || sc) return;
    scBusy = true; clearError(); $('sc').classList.add('busy');
    var started = Date.now();
    getChallenge(3)
      .then(function(ch){
        var nonce = 0, shift = 32 - ch.d;
        (function work(){
          var end = Date.now() + 30;
          while (Date.now() < end) {
            if ((sha256w0(ch.c + ':' + nonce) >>> shift) === 0) {
              var wait = Math.max(0, 700 - (Date.now() - started));
              return setTimeout(function(){
                sc = { c: ch.c, t: ch.t, s: ch.s, n: String(nonce) };
                scBusy = false; var el = $('sc'); el.classList.remove('busy'); el.classList.add('ok'); el.setAttribute('aria-checked','true');
                $('sc-text').textContent = 'Doğrulandı';
                refreshBtn();
                if (!IS_UNBAN && currentCode().length >= 4) submit();
              }, wait);
            }
            nonce++;
          }
          setTimeout(work, 0);
        })();
      })
      .catch(function(){ scBusy = false; $('sc').classList.remove('busy'); showError('Sunucuya ulaşılamadı. İnternetini kontrol edip kutucuğa tekrar bas.'); });
  }
  var btnLabel = 'Doğrula';
  function setLoading(on){ busy = on; btn.classList.toggle('loading', on); btnText.textContent = on ? 'Doğrulanıyor' : btnLabel; refreshBtn(); }

  $('sc').style.display = 'flex';
  $('sc').addEventListener('click', scStart);
  $('sc').addEventListener('keydown', function(e){ if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); scStart(); } });

  if (IS_UNBAN) {
    document.title = 'Yasak Kaldırma · Sentara';
    $('form-title').textContent = 'Yasağını kaldır';
    $('lead').textContent = "Aşağıdaki kuralları oku ve kabul et. Butona bastığında yasağın kalkar ve sunucu davet linki açılır.";
    $('hint').textContent = 'Link 14 gün geçerlidir · Bu hak yalnızca bir kez kullanılabilir.';
    $('rules').style.display = 'block';
    $('accept').addEventListener('change', function(){ accepted = this.checked; clearError(); refreshBtn(); });
    btnLabel = 'Yasağımı kaldır ve sunucuya dön';
    btnText.textContent = btnLabel;
    loadInfo();
  } else if (!INITIAL_CODE) {
    // Kod yoksa elle giriş alanını aç
    $('code-field').style.display = 'block';
    $('lead').textContent = "Discord'daki doğrulama kodunu gir ve kutucuğu işaretle.";
    $('who').style.display = 'none';
    codeInput.addEventListener('input', function(){ codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g,''); clearError(); refreshBtn(); });
    setTimeout(function(){ codeInput.focus(); }, 300);
  } else {
    $('chip').textContent = INITIAL_CODE; $('chip').style.display = 'inline-block';
    loadInfo(INITIAL_CODE);
  }

  function loadInfo(code){
    var infoUrl = IS_UNBAN
      ? '/api/honeypot/unban-info?' + new URLSearchParams(UNBAN).toString()
      : '/api/auth/bot-verify-info?code=' + encodeURIComponent(code);
    fetch(infoUrl)
      .then(function(r){ return r.json(); })
      .then(function(d){
        var av = $('av'); av.classList.remove('skeleton');
        if (d.avatar) av.style.backgroundImage = 'url("' + d.avatar.replace(/"/g,'') + '")';
        if (!d.valid) {
          $('who-name').textContent = 'Kod geçersiz';
          $('who-sub').textContent = 'Yeni bir kod alman gerekiyor';
          showError(d.error || 'Bu kod geçersiz.');
          return;
        }
        $('who-name').textContent = d.displayName || 'Discord kullanıcısı';
        $('who-sub').textContent = d.username ? '@' + d.username : 'Discord hesabı';
        if (IS_UNBAN && d.banned === false) $('lead').textContent = 'Yasağın zaten kaldırılmış görünüyor. Kuralları kabul edip butona basarsan sunucu davet linki açılır.';
        if (d.alreadyVerified) $('lead').textContent = 'Bu hesap zaten doğrulanmış görünüyor. Yine de onaylamak için kutucuğu işaretleyebilirsin.';
      })
      .catch(function(){ $('av').classList.remove('skeleton'); $('who-name').textContent = 'Discord kullanıcısı'; });
  }

  btn.addEventListener('click', submit);
  codeInput.addEventListener('keydown', function(e){ if (e.key === 'Enter') submit(); });

  function submit(){
    if (busy) return;
    var code = currentCode();
    if (code.length < 4) { showError('Lütfen doğrulama kodunu gir.'); codeInput.focus(); return; }
    if (IS_UNBAN && !accepted) { showError('Devam etmek için kuralları kabul etmelisin.'); return; }
    if (!sc) { showError('Lütfen "Ben robot değilim" kutucuğunu işaretle.'); return; }
    clearError(); setLoading(true); $('st2').classList.add('on');

    var submitUrl = IS_UNBAN ? '/api/honeypot/unban' : '/api/auth/bot-verify-code';
    var body = IS_UNBAN
      ? { u: UNBAN.u, i: UNBAN.i, s: UNBAN.s, accepted: true, captcha: sc }
      : { code: code, captcha: sc };
    fetch(submitUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    .then(function(r){ return r.json().catch(function(){ return { error: 'Sunucu şu an yanıt veremedi. Biraz sonra tekrar dene.' }; }).then(function(d){ return { ok: r.ok, d: d }; }); })
    .then(function(res){
      if (res.ok && res.d.success) {
        $('st3').classList.add('on');
        if (IS_UNBAN) {
          $('done-title').textContent = 'Yasağın kaldırıldı';
          $('done-lead').textContent = res.d.inviteUrl
            ? 'Tekrar hoş geldin. Aşağıdaki butonla ' + (res.d.guildName || 'sunucuya') + ' geri katılabilirsin. Davet tek kullanımlıktır.'
            : 'Tekrar hoş geldin. Sunucuya mevcut bir davet linkiyle geri katılabilirsin.';
          if (res.d.inviteUrl) { $('done-primary').href = res.d.inviteUrl; $('done-primary').textContent = 'Sunucuya geri katıl'; }
          $('done-secondary').style.display = 'none';
          $('form-view').style.display = 'none';
          $('done-view').classList.add('show');
          if (res.d.inviteUrl) setTimeout(function(){ window.location.href = res.d.inviteUrl; }, 1200);
          return;
        } else if (res.d.displayName) $('done-title').textContent = 'Hoş geldin, ' + res.d.displayName;
        $('form-view').style.display = 'none';
        $('done-view').classList.add('show');
        return;
      }
      setLoading(false); $('st2').classList.remove('on');
      showError(res.d.error || 'Doğrulama tamamlanamadı. Tekrar dene.');
      resetCaptcha();
    })
    .catch(function(){
      setLoading(false); $('st2').classList.remove('on');
      showError('Bağlantı hatası. İnternetini kontrol edip tekrar dene.');
      resetCaptcha();
    });
  }
  function resetCaptcha(){ scReset(); $('sc-text').textContent = 'Ben robot değilim'; refreshBtn(); }
})();
</script>
</body>
</html>`;
}

// ── ADMIN PANEL ENDPOINTS ──

// Middleware: Admin kontrolü
const isAdmin = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ error: "Giriş yapmalısınız" });
  }

  // Check if user is admin (örn: ADMIN_ROLE_ID'si varsa, Roblox grup admini vs.)
  const isUserAdmin = req.user.isAdmin ||
    req.user.discordId === process.env.DISCORD_OWNER_ID ||
    (req.user.rolesInRobloxGroup && req.user.rolesInRobloxGroup.includes("Admin"));

  if (!isUserAdmin) {
    return res.status(403).json({ error: "Yetkiniz yok" });
  }

  next();
};


// Aktif Kullanıcılar (24 saatte aktif olanlar)
router.get("/api/admin/aktif-kullanicilar", isAdmin, (req, res) => {
  try {
    const { users } = require("../../models/Store");
    const activeUserIds = UserActivityLog.getActiveUsers();
    const formatted = activeUserIds.map(id => {
      const u = users.findOne({ discordId: id });
      return u ? `${u.discordUsername || u.username} (${id})` : id;
    });
    res.json({ success: true, count: formatted.length, users: formatted });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// İnaktif Kullanıcılar (24+ saatin üzerinde inaktif)
router.get("/api/admin/inaktif-kullanicilar", isAdmin, (req, res) => {
  try {
    const { users } = require("../../models/Store");
    const inactiveUserIds = UserActivityLog.getInactiveUsers(24);
    const formatted = inactiveUserIds.map(id => {
      const u = users.findOne({ discordId: id });
      return u ? `${u.discordUsername || u.username} (${id})` : id;
    });
    res.json({ success: true, count: formatted.length, users: formatted });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Aktivite Geçmişi (Belirli kullanıcı)
router.get("/api/admin/aktivite-gecmisi/:discordId", isAdmin, (req, res) => {
  try {
    const { discordId } = req.params;
    const activities = UserActivityLog.getByUser(discordId, 100);

    res.json({
      success: true,
      discordId,
      count: activities.length,
      activities: activities.map(a => ({
        id: a.id,
        type: a.activityType,
        details: a.details,
        timestamp: a.iso
      }))
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Kurallar Kabul Listesi
router.get("/api/admin/kurallar-kabul", isAdmin, (req, res) => {
  try {
    const RulesAcceptance = require("../../models/RulesAcceptance");
    const acceptances = RulesAcceptance.getAllAcceptances();

    res.json({
      success: true,
      total: acceptances.length,
      acceptances: acceptances.map(a => ({
        discordId: a.discordId,
        ruleVersion: a.ruleVersion,
        acceptedAt: a.acceptedAt
      }))
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Aktivite İstatistikleri
router.get("/api/admin/istatistikler", isAdmin, (req, res) => {
  try {
    const activeUsers = UserActivityLog.getActiveUsers();
    const inactiveUsers = UserActivityLog.getInactiveUsers(24);
    const RulesAcceptance = require("../../models/RulesAcceptance");
    const rulesAcceptances = RulesAcceptance.getAllAcceptances();

    res.json({
      success: true,
      stats: {
        aktifKullanicilar: activeUsers.length,
        inaktifKullanicilar: inactiveUsers.length,
        kurallarKabul: rulesAcceptances.length,
        toplamAktivite: UserActivityLog.getAllLogs().length
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ── BRIEFING FORM SUBMISSION ──

router.post("/api/briefing/submit", (req, res) => {
  if (!req.user) {
    return res.status(401).json({ error: "Giriş yapmalısınız" });
  }

  try {
    const { answers } = req.body;
    if (!answers || typeof answers !== 'object') {
      return res.status(400).json({ error: "Geçersiz form verisi" });
    }

    const BriefingFormCompletion = require("../../models/BriefingFormCompletion");
    BriefingFormCompletion.complete(req.user.discordId, answers);

    // Activity log
    UserActivityLog.log(req.user.discordId, "PROFILE_UPDATE", {
      action: "briefing_form_completed",
      answers: Object.keys(answers)
    });

    res.json({
      success: true,
      message: "Form başarıyla gönderildi!",
      redirectUrl: "/briefing"
    });
  } catch (error) {
    console.error("[briefing/submit]", error);
    res.status(500).json({ error: error.message || "Sunucu hatası" });
  }
});

module.exports = router;

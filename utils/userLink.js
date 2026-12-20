const User = require("../models/User");

function normalizeId(id) {
  if (id === null || id === undefined || id === "") return null;
  return String(id);
}

/**
 * Discord ID ile kullanıcı bulur (string/number uyumlu).
 */
async function findUserByDiscordId(discordId) {
  const id = normalizeId(discordId);
  if (!id) return null;

  // Aynı Discord ID'si için birden fazla kayıt olabilir (eski /dogrula, site girişi vb.):
  // Roblox bağlantısı olanı tercih et.
  const all = await User.find({});
  const matches = all.filter((u) => normalizeId(u.discordId) === id);
  let user = matches.find((u) => hasRobloxLink(u)) || matches[0] || null;
  if (user && hasRobloxLink(user)) return user;

  // Bellekteki kopya eski olabilir (bağlantı başka bir kopyada/serviste yapılıp MongoDB'ye yazılmış):
  // MongoDB'deki güncel kayıtta Roblox bağlantısı varsa onu al ve belleğe işle.
  try {
    const fromDb = await findLinkInMongo(id);
    if (fromDb) {
      if (!user) {
        user = new User({ discordId: id });
      }
      user.robloxId = String(fromDb.robloxId);
      if (fromDb.robloxUsername) user.robloxUsername = fromDb.robloxUsername;
      await user.save();
      console.log(`[userLink] ${id} için Roblox bağlantısı MongoDB'den geri alındı (${fromDb.robloxId}).`);
      return user;
    }
  } catch (err) {
    console.warn('[userLink] MongoDB bağlantı kontrolü:', err.message);
  }
  return user;
}

async function findLinkInMongo(id) {
  const db = require("../models/db");
  if (!db.isMongoActive()) return null;
  const Record = db.getRecord();
  if (!Record) return null;
  const docs = await Record.find({
    collection: "users",
    $or: [{ "data.discordId": id }, { "data.discordId": Number(id) }],
    "data.robloxId": { $nin: [null, "", "null", "undefined"] },
  }).lean().limit(5).maxTimeMS(2000);
  const doc = (docs || []).find((d) => d?.data?.robloxId);
  return doc ? doc.data : null;
}

/**
 * Kayıt yoksa minimal Discord profili oluşturur.
 */
async function ensureDiscordUser(discordUser) {
  const discordId = normalizeId(discordUser.id);
  let user = await findUserByDiscordId(discordId);

  if (!user) {
    user = new User({
      discordId,
      discordUsername: discordUser.username,
      discordAvatar: discordUser.displayAvatarURL?.() || null,
    });
    await user.save();
    const { saveStoreNow } = require("../models/Store");
    saveStoreNow();
  }

  return user;
}

function hasRobloxLink(user) {
  if (!user) return false;
  const robloxId = normalizeId(user.robloxId);
  return Boolean(robloxId && robloxId !== "undefined" && robloxId !== "null");
}

module.exports = {
  normalizeId,
  findUserByDiscordId,
  ensureDiscordUser,
  hasRobloxLink,
};

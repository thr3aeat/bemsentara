const axios = require('axios');
const { EmbedBuilder } = require('discord.js');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../utils/logger');

const STATE_FILE = path.join(__dirname, '../../status_state.json');

let lastStatusMessageId = null;
// Arıza bildirimi durumu: aynı arıza için tekrar DM atılmaz, düzelince bir kez haber verilir
let alertState = { failing: [], alertedAt: 0 };
let lastResults = [];
let monitorTimer = null;
const startTime = Date.now();

// Kayıtlı mesaj ID'sini yükle
try {
  if (fs.existsSync(STATE_FILE)) {
    const data = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (data && data.alertState) alertState = data.alertState;
    if (data && data.messageId) {
      lastStatusMessageId = data.messageId;
      logger.info('MONİTOR', `Önceki durum mesaj ID yüklendi: ${lastStatusMessageId}`);
    }
  }
} catch (e) {
  logger.warn('MONİTOR', 'Durum kayıt dosyası okunamadı:', e.message);
}

function saveStatusMessageId(id) {
  lastStatusMessageId = id;
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify({ messageId: id, alertState, updatedAt: Date.now() }, null, 2), 'utf8');
  } catch (e) {
    logger.warn('MONİTOR', 'Durum mesaj ID kaydedilemedi:', e.message);
  }
}

function formatUptime(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (days > 0) parts.push(`${days} gün`);
  if (hours > 0 || days > 0) parts.push(`${hours} saat`);
  if (minutes > 0 || hours > 0 || days > 0) parts.push(`${minutes} dakika`);
  parts.push(`${seconds} saniye`);
  return parts.join(' ');
}

async function checkServiceHealth(service) {
  const start = Date.now();
  try {
    const response = await axios.get(service.url, {
      timeout: 15000,
      validateStatus: () => true,
      headers: {
        'User-Agent': 'EkoYildiz-Monitor/2.0'
      }
    });
    const duration = Date.now() - start;
    const isOk = response.status >= 200 && response.status < 400;
    return {
      name: service.name,
      url: service.url,
      ok: isOk,
      status: response.status,
      duration,
      error: isOk ? null : `HTTP ${response.status} (${response.statusText || 'Hata'})`
    };
  } catch (err) {
    const duration = Date.now() - start;
    return {
      name: service.name,
      url: service.url,
      ok: false,
      status: null,
      duration,
      error: err.code === 'ECONNABORTED' ? 'Zaman aşımı (> 15s)' : (err.message || 'Bağlantı hatası')
    };
  }
}

// Deploy/yeniden başlatma sırasında site birkaç dakika 503 verebilir; bu sürede uyarı gönderilmez.
const STARTUP_GRACE_MS = 3 * 60 * 1000;
// Bir servis ancak bu kadar ardışık denemede de başarısızsa "arızalı" sayılır.
const RETRY_ATTEMPTS = 3;
const RETRY_DELAY_MS = 30 * 1000;
// Arıza sürerse hatırlatma en erken bu kadar sonra tekrar gönderilir.
const REMIND_AFTER_MS = 6 * 60 * 60 * 1000;

const wait = (ms) => new Promise(r => setTimeout(r, ms));

async function checkWithRetry(service) {
  let result = await checkServiceHealth(service);
  for (let i = 1; i < RETRY_ATTEMPTS && !result.ok; i++) {
    await wait(RETRY_DELAY_MS);
    result = await checkServiceHealth(service);
  }
  return result;
}

async function notifyEko(client, embed) {
  try {
    const ekoUser = await client.users.fetch(config.EKO_USER_ID).catch(() => null);
    if (ekoUser) await ekoUser.send({ embeds: [embed] });
  } catch (dmErr) {
    logger.error('MONİTOR DM', 'DM bildirim gönderiminde hata:', dmErr);
  }
}

async function handleAlerts(client, results) {
  const now = Date.now();
  const failed = results.filter(r => !r.ok);
  const failingNames = failed.map(r => r.name).sort();
  const prev = (alertState.failing || []).slice().sort();
  const nowUnix = Math.floor(now / 1000);

  if (failed.length === 0) {
    if (prev.length) {
      alertState = { failing: [], alertedAt: 0 };
      await notifyEko(client, new EmbedBuilder()
        .setTitle('✅ EkoYıldız sistemleri tekrar çalışıyor')
        .setDescription(`Daha önce bildirilen arıza giderildi: ${prev.map(n => `**${n}**`).join(', ')}\n⏰ <t:${nowUnix}:F>`)
        .setColor(0x22c55e)
        .setTimestamp());
    }
    return;
  }

  if (now - startTime < STARTUP_GRACE_MS) {
    logger.warn('MONİTOR', `Açılış toleransı: ${failingNames.join(', ')} henüz hazır değil, uyarı gönderilmedi.`);
    return;
  }

  const sameIssue = prev.join('|') === failingNames.join('|');
  if (sameIssue && now - (alertState.alertedAt || 0) < REMIND_AFTER_MS) {
    logger.warn('MONİTOR', `Arıza sürüyor (${failingNames.join(', ')}), tekrar DM gönderilmedi.`);
    return;
  }

  alertState = { failing: failingNames, alertedAt: now };
  const failedDetails = failed
    .map(r => `• **${r.name}** (\`${r.url}\`)\n  └ ❌ *Hata:* \`${r.error}\``)
    .join('\n');
  await notifyEko(client, new EmbedBuilder()
    .setTitle('🚨 [SİSTEM UYARISI] EkoYıldız Sistemlerinde Arıza!')
    .setDescription(
      `Merhaba Eko, ${RETRY_ATTEMPTS} ardışık kontrolde (yaklaşık ${Math.round((RETRY_ATTEMPTS - 1) * RETRY_DELAY_MS / 1000)} sn) ` +
      `sistemlerde arıza tespit edildi:\n\n${failedDetails}\n\n📍 **Kanal:** <#${config.STATUS_CHANNEL_ID}>\n⏰ **Zaman:** <t:${nowUnix}:F>\n\n` +
      `-# Arıza sürerse ${REMIND_AFTER_MS / 3600000} saatte bir hatırlatılır; düzelince haber verilir.`)
    .setColor(0xef4444)
    .setTimestamp());
  logger.info('MONİTOR', `Arıza DM bildirimi ${config.EKO_USER_ID} kullanıcısına gönderildi.`);
}

async function performSystemCheck(client) {
  if (!client || (typeof client.isReady === 'function' && !client.isReady())) {
    logger.warn('MONİTOR', 'Client hazır olmadığı için sistem kontrolü atlandı.');
    return { allActive: false, results: [], uptimeStr: '0 saniye' };
  }

  logger.info('MONİTOR', `Sistem kontrolü başlatılıyor (${config.MONITORED_SERVICES.length} servis)...`);
  const results = await Promise.all(config.MONITORED_SERVICES.map(s => checkWithRetry(s)));
  lastResults = results;

  const allActive = results.every(r => r.ok);
  const uptimeStr = formatUptime(Date.now() - startTime);

  // Embedsiz, link ve isim içermeyen kısa ve net düz metin (Plain Text)
  let statusText = '';
  if (allActive) {
    statusText = `:information_source: **EkoYıldız sistemleri aktif. Kaç saatir ve gündür? ${uptimeStr}**`;
  } else {
    statusText = `⚠️ **Birkaç sistemde hata oluştu.. Ekibimize bu durum bildirildi. Düzeltmek için çalışıyoruz.**`;
  }

  await handleAlerts(client, results);

  // Bildirim Kanalında TEK DÜZ METİN MESAJI YÖNETİMİ (1518692466860101915)
  try {
    const channel = client?.channels?.fetch ? await client.channels.fetch(config.STATUS_CHANNEL_ID).catch(() => null) : null;
    if (channel && channel.isTextBased()) {
      let targetMessage = null;

      // 1. Kaydedilmiş mesaj ID'si ile fetch etmeyi dene
      if (lastStatusMessageId) {
        try {
          targetMessage = await channel.messages.fetch(lastStatusMessageId);
        } catch (e) {
          targetMessage = null;
        }
      }

      // 2. Bulunamadıysa kanaldaki son 50 mesajı tara ve botun son mesajını yakala
      if (!targetMessage) {
        try {
          const recent = await channel.messages.fetch({ limit: 50 });
          const botMessages = recent.filter(m => m.author.id === client.user.id);
          if (botMessages.size > 0) {
            targetMessage = botMessages.first();
            // Kanaldaki botun eski mükerrer mesajlarını temizle
            const oldDuplicates = botMessages.filter(m => m.id !== targetMessage.id);
            for (const [_, dup] of oldDuplicates) {
              await dup.delete().catch(() => {});
            }
          }
        } catch (e) {
          targetMessage = null;
        }
      }

      // 3. Mesaj varsa DÜZENLE (Embedsiz Düz Metin), yoksa YENİ AT ve ID'yi kaydet
      if (targetMessage) {
        await targetMessage.edit({ content: statusText, embeds: [] });
        saveStatusMessageId(targetMessage.id);
        logger.success('MONİTOR', `Kanal (#${config.STATUS_CHANNEL_ID}) durum mesajı (${targetMessage.id}) DÜZENLENDİ: "${statusText}"`);
      } else {
        const sent = await channel.send({ content: statusText, embeds: [] });
        saveStatusMessageId(sent.id);
        logger.success('MONİTOR', `Kanal (#${config.STATUS_CHANNEL_ID}) için TEK durum mesajı (${sent.id}) OLUŞTURULDU.`);
      }
    } else {
      logger.warn('MONİTOR', `Hedef durum kanalı (${config.STATUS_CHANNEL_ID}) bulunamadı veya bota yazma yetkisi yok.`);
    }
  } catch (chanErr) {
    logger.error('MONİTOR KANAL', 'Kanal mesajı güncellenirken hata:', chanErr);
  }

  return { allActive, results, uptimeStr, statusText };
}

function startMonitoring(client) {
  if (monitorTimer) clearInterval(monitorTimer);

  // Bot açıldıktan 4 saniye sonra tek durum mesajını oluştur veya güncelle
  setTimeout(() => {
    performSystemCheck(client)
      .then(r => {
        // Açılışta site henüz hazır değilse tolerans süresi bitince yeniden kontrol et
        if (r && !r.allActive) {
          setTimeout(() => performSystemCheck(client).catch(() => {}), Math.max(0, STARTUP_GRACE_MS - (Date.now() - startTime)) + 15000);
        }
      })
      .catch(err => logger.error('MONİTOR İLK', 'İlk kontrolde hata:', err));
  }, 4000);

  // Her 1 saatte bir (3600000 ms) AYNI MESAJI DÜZENLE
  monitorTimer = setInterval(() => {
    performSystemCheck(client).catch(err => logger.error('MONİTOR PERİYODİK', 'Periyodik kontrolde hata:', err));
  }, config.MONITOR_INTERVAL_MS);

  logger.success('MONİTOR', `1 saatlik otomatik durum mesajı düzenleme servisi aktif.`);
}

module.exports = {
  startMonitoring,
  performSystemCheck,
  getHealthResults: () => lastResults,
  getUptimeString: () => formatUptime(Date.now() - startTime),
  getStartTime: () => startTime
};

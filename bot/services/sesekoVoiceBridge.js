'use strict';

const crypto = require('crypto');
const { spawn } = require('child_process');
const { PassThrough } = require('stream');
const axios = require('axios');
const { ChannelType } = require('discord.js');
const {
  joinVoiceChannel,
  getVoiceConnection,
  VoiceConnectionStatus,
  AudioPlayerStatus,
  NoSubscriberBehavior,
  EndBehaviorType,
  createAudioPlayer,
  createAudioResource,
  StreamType,
  entersState,
} = require('@discordjs/voice');
const { getDiscordClient } = require('../discordClient');
const { SESSION_SECRET } = require('../../config');
const logger = require('../../utils/logger');

let prism = null;
try {
  prism = require('prism-media');
} catch (_) {
  prism = null;
}

let OpusScript = null;
try {
  OpusScript = require('opusscript');
} catch (_) {
  OpusScript = null;
}

// 48kHz, Stereo (2 ch), 16-bit LE = 192000 bytes/sec => 20ms frame = 3840 bytes
const STEREO_20MS_BYTES = 3840;
const MAX_BUFFER_BYTES = STEREO_20MS_BYTES * 10; // ~200ms max queue to keep latency low

const ANNOUNCEMENT_TEXT =
  'Yönetim Kurulu sesli olarak toplantıya katılım sağlayacaktır. EkoYıldız Stüdyoları ve hizmetleri, kalite standartları gereği konuşmayı takip eder.';

let cachedAnnouncementMp3 = null;

/**
 * 48kHz Mono 16-bit LE PCM -> 48kHz Stereo 16-bit LE PCM
 */
function monoToStereoInt16(monoBuf) {
  if (!monoBuf || monoBuf.length < 2) return Buffer.alloc(0);
  const sampleCount = Math.floor(monoBuf.length / 2);
  const stereo = Buffer.allocUnsafe(sampleCount * 4);
  for (let i = 0; i < sampleCount; i++) {
    const sample = monoBuf.readInt16LE(i * 2);
    const outOff = i * 4;
    stereo.writeInt16LE(sample, outOff);
    stereo.writeInt16LE(sample, outOff + 2);
  }
  return stereo;
}

/**
 * 48kHz Stereo 16-bit LE PCM -> 48kHz Mono 16-bit LE PCM
 */
function stereoToMonoInt16(stereoBuf) {
  if (!stereoBuf || stereoBuf.length < 4) return Buffer.alloc(0);
  const sampleCount = Math.floor(stereoBuf.length / 4);
  const mono = Buffer.allocUnsafe(sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    const off = i * 4;
    const l = stereoBuf.readInt16LE(off);
    const r = stereoBuf.readInt16LE(off + 2);
    mono.writeInt16LE((l + r) >> 1, i * 2);
  }
  return mono;
}

/**
 * Google Translate TTS üzerinden Türkçe kurumsal anons MP3'ünü indirir ve önbelleğe alır
 */
async function fetchAnnouncementMp3(text = ANNOUNCEMENT_TEXT) {
  if (text === ANNOUNCEMENT_TEXT && cachedAnnouncementMp3 && cachedAnnouncementMp3.length > 512) {
    return cachedAnnouncementMp3;
  }

  const url = `https://translate.google.com/translate_tts?ie=UTF-8&tl=tr&client=tw-ob&q=${encodeURIComponent(text)}`;
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 12000,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    },
  });

  const buf = Buffer.from(res.data);
  if (!buf || buf.length < 256) {
    throw new Error('TTS ses verisi alınamadı.');
  }

  if (text === ANNOUNCEMENT_TEXT) {
    cachedAnnouncementMp3 = buf;
  }
  return buf;
}

/**
 * MP3 Buffer'ını sistemdeki FFmpeg ile 48kHz Stereo 16-bit LE PCM'e çevirir
 */
function decodeMp3ToStereoPcmWithFfmpeg(mp3Buf) {
  return new Promise((resolve, reject) => {
    let ffmpegBin = 'ffmpeg';
    try {
      if (prism && prism.FFmpeg && typeof prism.FFmpeg.getInfo === 'function') {
        const info = prism.FFmpeg.getInfo();
        if (info && info.command) ffmpegBin = info.command;
      }
    } catch (_) {}

    const ff = spawn(ffmpegBin, [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', 'pipe:0',
      '-f', 's16le',
      '-ar', '48000',
      '-ac', '2',
      'pipe:1',
    ]);

    const chunks = [];
    ff.stdout.on('data', (c) => chunks.push(c));
    ff.on('error', (err) => reject(err));
    ff.on('close', (code) => {
      if (code === 0 && chunks.length > 0) {
        resolve(Buffer.concat(chunks));
      } else {
        reject(new Error(`ffmpeg exit ${code}`));
      }
    });

    ff.stdin.on('error', () => {});
    ff.stdin.end(mp3Buf);
  });
}

/**
 * İmzalı /seseko erişim token'ı üretir (HMAC-SHA256)
 */
function createAccessToken({ userId = '', username = 'Kullanıcı', guildId = '', channelId = '', ttlMs = 6 * 60 * 60 * 1000 } = {}) {
  const payload = {
    uid: String(userId || ''),
    un: String(username || 'Kullanıcı').slice(0, 64),
    gid: String(guildId || ''),
    cid: String(channelId || ''),
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', String(SESSION_SECRET || 'seseko-secret'))
    .update(`seseko:${encoded}`)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

/**
 * İmzalı /seseko erişim token'ını doğrular
 */
function verifyAccessToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto
    .createHmac('sha256', String(SESSION_SECRET || 'seseko-secret'))
    .update(`seseko:${encoded}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload || typeof payload.exp !== 'number' || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch (_) {
    return null;
  }
}

class SesekoVoiceBridge {
  constructor() {
    this.connection = null;
    this.player = null;
    this.pcmStream = null;
    this.resource = null;
    this.guildId = null;
    this.channelId = null;
    this.guildName = null;
    this.channelName = null;
    this.connectedAt = null;
    this.requestedBy = null;
    this.outputVolume = 1.0; // 0.0 - 2.0
    this.packetsIn = 0;
    this.packetsOut = 0;
    this.lastAudioInAt = 0;
    this.announcementPlaying = false;
    this._announcementTimer = null;

    // Discord receiver subscriptions (userId -> { opusStream, cleanup })
    this.activeReceivers = new Map();
    this.speakingUsers = new Map(); // userId -> { userId, username, avatar }

    // Event listeners (WebSocket server subscribes)
    this.statusListeners = new Set();
    this.audioOutListeners = new Set(); // (monoPcmBuf, userId)
    this.speakerListeners = new Set();  // ({ userId, username, avatar, speaking })
    this.announcementListeners = new Set(); // ({ text, needsClientPlayback })
  }

  onStatus(fn) {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  onDiscordAudio(fn) {
    this.audioOutListeners.add(fn);
    return () => this.audioOutListeners.delete(fn);
  }

  onSpeakerChange(fn) {
    this.speakerListeners.add(fn);
    return () => this.speakerListeners.delete(fn);
  }

  onAnnouncement(fn) {
    this.announcementListeners.add(fn);
    return () => this.announcementListeners.delete(fn);
  }

  _emitStatus() {
    const st = this.getStatus();
    for (const fn of this.statusListeners) {
      try { fn(st); } catch (_) {}
    }
  }

  _emitDiscordAudio(monoPcmBuf, userId) {
    if (!monoPcmBuf || monoPcmBuf.length === 0) return;
    this.packetsOut++;
    for (const fn of this.audioOutListeners) {
      try { fn(monoPcmBuf, userId); } catch (_) {}
    }
  }

  _emitSpeaker(info) {
    for (const fn of this.speakerListeners) {
      try { fn(info); } catch (_) {}
    }
  }

  _emitAnnouncement(payload) {
    for (const fn of this.announcementListeners) {
      try { fn(payload); } catch (_) {}
    }
  }

  _stopAnnouncementTimer() {
    if (this._announcementTimer) {
      clearInterval(this._announcementTimer);
      this._announcementTimer = null;
    }
    this.announcementPlaying = false;
  }

  /**
   * Bot ses kanalına girdiğinde kurumsal Türkçe sesli anonsu Discord'da çalar.
   * Sunucuda FFmpeg varsa doğrudan Discord'a çalar; yoksa bağlı tarayıcıya fallback sinyali yollar.
   */
  async playJoinAnnouncement() {
    if (!this.connection || this.connection.state.status !== VoiceConnectionStatus.Ready) {
      return false;
    }

    this._stopAnnouncementTimer();

    try {
      const mp3Buf = await fetchAnnouncementMp3(ANNOUNCEMENT_TEXT);
      const stereoPcm = await decodeMp3ToStereoPcmWithFfmpeg(mp3Buf);

      if (!this.connection || this.connection.state.status !== VoiceConnectionStatus.Ready) {
        return false;
      }

      this._ensureAudioPipeline();
      this.announcementPlaying = true;
      this._emitAnnouncement({ text: ANNOUNCEMENT_TEXT, needsClientPlayback: false });
      logger.info('[SesekoVoice] Kurumsal giriş anonsu Discord ses kanalında oynatılıyor...');

      let offset = 0;
      this._announcementTimer = setInterval(() => {
        if (!this.connection || this.connection.state.status !== VoiceConnectionStatus.Ready || !this.pcmStream || this.pcmStream.destroyed) {
          this._stopAnnouncementTimer();
          return;
        }
        if (offset >= stereoPcm.length) {
          this._stopAnnouncementTimer();
          logger.info('[SesekoVoice] Kurumsal giriş anonsu tamamlandı.');
          return;
        }
        const end = Math.min(offset + STEREO_20MS_BYTES, stereoPcm.length);
        let chunk = stereoPcm.subarray(offset, end);
        if (chunk.length < STEREO_20MS_BYTES) {
          const padded = Buffer.alloc(STEREO_20MS_BYTES);
          chunk.copy(padded);
          chunk = padded;
        }
        this.pcmStream.write(chunk);
        offset = end;
      }, 20);

      return true;
    } catch (err) {
      logger.warn(`[SesekoVoice] Sunucu tarafı FFmpeg anonsu atlandı (${err.message}); tarayıcı fallback tetikleniyor.`);
      this._emitAnnouncement({ text: ANNOUNCEMENT_TEXT, needsClientPlayback: true });
      return false;
    }
  }

  _ensureAudioPipeline() {
    if (!this.player) {
      this.player = createAudioPlayer({
        behaviors: {
          noSubscriber: NoSubscriberBehavior.Play,
        },
      });

      this.player.on('error', (err) => {
        logger.warn(`[SesekoVoice] AudioPlayer hatası: ${err && err.message}`);
        this._resetPcmStream();
      });

      this.player.on(AudioPlayerStatus.Idle, () => {
        if (this.connection && this.connection.state.status !== VoiceConnectionStatus.Destroyed) {
          this._resetPcmStream();
        }
      });
    }

    if (!this.pcmStream || this.pcmStream.destroyed || this.pcmStream.writableEnded) {
      this._resetPcmStream();
    }
  }

  _resetPcmStream() {
    try {
      if (this.pcmStream && !this.pcmStream.destroyed) {
        this.pcmStream.destroy();
      }
    } catch (_) {}

    this.pcmStream = new PassThrough({ highWaterMark: MAX_BUFFER_BYTES });
    this.pcmStream.on('error', () => {});

    this.resource = createAudioResource(this.pcmStream, {
      inputType: StreamType.Raw,
      inlineVolume: true,
    });

    if (this.resource.volume) {
      this.resource.volume.setVolume(this.outputVolume);
    }

    if (this.player) {
      this.player.play(this.resource);
    }
  }

  _sendSilenceKick() {
    try {
      if (this.pcmStream && !this.pcmStream.destroyed) {
        this.pcmStream.write(Buffer.alloc(STEREO_20MS_BYTES * 2));
      }
    } catch (_) {}
  }

  _setupReceiver(connection, guild) {
    if (!connection || !connection.receiver) return;
    const receiver = connection.receiver;

    receiver.speaking.removeAllListeners('start');
    receiver.speaking.removeAllListeners('end');

    receiver.speaking.on('start', async (userId) => {
      const client = getDiscordClient();
      if (client && client.user && userId === client.user.id) return;

      let username = `Kullanıcı ${userId.slice(-4)}`;
      let avatar = null;
      try {
        const member = guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null);
        if (member) {
          username = member.displayName || member.user.username;
          avatar = member.user.displayAvatarURL({ size: 64, extension: 'png' });
        }
      } catch (_) {}

      const info = { userId, username, avatar, speaking: true };
      this.speakingUsers.set(userId, info);
      this._emitSpeaker(info);

      if (this.activeReceivers.has(userId)) return;

      try {
        const opusStream = receiver.subscribe(userId, {
          end: {
            behavior: EndBehaviorType.AfterSilence,
            duration: 450,
          },
        });

        let cleanup = null;

        if (prism && prism.opus && prism.opus.Decoder) {
          const decoder = new prism.opus.Decoder({
            rate: 48000,
            channels: 2,
            frameSize: 960,
          });

          opusStream.pipe(decoder);

          decoder.on('data', (stereoPcm) => {
            if (this.audioOutListeners.size === 0) return;
            const mono = stereoToMonoInt16(stereoPcm);
            this._emitDiscordAudio(mono, userId);
          });

          decoder.on('error', () => {});
          cleanup = () => {
            try { opusStream.unpipe(decoder); } catch (_) {}
            try { decoder.destroy(); } catch (_) {}
            try { opusStream.destroy(); } catch (_) {}
          };
        } else if (OpusScript) {
          const decoder = new OpusScript(48000, 2, OpusScript.Application.AUDIO);
          opusStream.on('data', (opusPacket) => {
            if (this.audioOutListeners.size === 0) return;
            try {
              const stereoPcm = decoder.decode(opusPacket);
              if (stereoPcm && stereoPcm.length) {
                const mono = stereoToMonoInt16(Buffer.from(stereoPcm));
                this._emitDiscordAudio(mono, userId);
              }
            } catch (_) {}
          });
          cleanup = () => {
            try { opusStream.destroy(); } catch (_) {}
            try { decoder.delete(); } catch (_) {}
          };
        }

        this.activeReceivers.set(userId, { opusStream, cleanup });

        const onEnd = () => {
          const entry = this.activeReceivers.get(userId);
          if (entry) {
            this.activeReceivers.delete(userId);
            if (entry.cleanup) entry.cleanup();
          }
          if (this.speakingUsers.has(userId)) {
            const prev = this.speakingUsers.get(userId);
            this.speakingUsers.delete(userId);
            this._emitSpeaker({ ...prev, speaking: false });
          }
        };

        opusStream.once('end', onEnd);
        opusStream.once('close', onEnd);
        opusStream.on('error', onEnd);
      } catch (err) {
        logger.warn(`[SesekoVoice] Receiver subscribe hatası (${userId}): ${err && err.message}`);
      }
    });

    receiver.speaking.on('end', (userId) => {
      if (this.speakingUsers.has(userId)) {
        const prev = this.speakingUsers.get(userId);
        this.speakingUsers.delete(userId);
        this._emitSpeaker({ ...prev, speaking: false });
      }
    });
  }

  _clearAllReceivers() {
    for (const [, entry] of this.activeReceivers.entries()) {
      try { if (entry.cleanup) entry.cleanup(); } catch (_) {}
    }
    this.activeReceivers.clear();
    this.speakingUsers.clear();
  }

  async joinChannel(guildId, channelId, requestedBy = null) {
    const client = getDiscordClient();
    if (!client || !client.isReady()) {
      throw new Error('Discord botu henüz hazır değil.');
    }

    const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
    if (!guild) {
      throw new Error('Belirtilen Discord sunucusu bulunamadı.');
    }

    const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
    if (!channel || (channel.type !== ChannelType.GuildVoice && channel.type !== ChannelType.GuildStageVoice)) {
      throw new Error('Geçerli bir ses kanalı bulunamadı.');
    }

    if (this.connection && this.guildId && this.guildId !== guild.id) {
      this.leaveChannel();
    }

    this._clearAllReceivers();
    this._stopAnnouncementTimer();

    const existing = getVoiceConnection(guild.id);
    let connection = existing;

    if (!connection || connection.joinConfig.channelId !== channel.id || connection.state.status === VoiceConnectionStatus.Destroyed) {
      if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) {
        try { connection.destroy(); } catch (_) {}
      }
      connection = joinVoiceChannel({
        channelId: channel.id,
        guildId: guild.id,
        adapterCreator: guild.voiceAdapterCreator,
        selfDeaf: false,
        selfMute: false,
      });
    }

    this.connection = connection;
    this.guildId = guild.id;
    this.channelId = channel.id;
    this.guildName = guild.name;
    this.channelName = channel.name;
    this.connectedAt = Date.now();
    this.requestedBy = requestedBy;

    this._ensureAudioPipeline();
    connection.subscribe(this.player);

    connection.removeAllListeners(VoiceConnectionStatus.Disconnected);
    connection.removeAllListeners(VoiceConnectionStatus.Destroyed);

    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5000),
        ]);
      } catch (_) {
        if (this.connection === connection) {
          this.leaveChannel();
        }
      }
    });

    connection.on(VoiceConnectionStatus.Destroyed, () => {
      if (this.connection === connection) {
        this._stopAnnouncementTimer();
        this._clearAllReceivers();
        this.connection = null;
        this.guildId = null;
        this.channelId = null;
        this.guildName = null;
        this.channelName = null;
        this.connectedAt = null;
        this._emitStatus();
      }
    });

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 15000);
    } catch (err) {
      this.leaveChannel();
      throw new Error(`Ses kanalına bağlanılamadı (zaman aşımı): ${err.message}`);
    }

    if (channel.type === ChannelType.GuildStageVoice) {
      try {
        await guild.members.me?.voice?.setSuppressed(false);
      } catch (_) {}
    }

    this._sendSilenceKick();
    this._setupReceiver(connection, guild);
    logger.success(`[SesekoVoice] Bot sese bağlandı: ${guild.name} / #${channel.name}`);
    this._emitStatus();

    // Kısa bağlantı stabilizasyonu sonrası sesli kurumsal giriş anonsunu çal
    setTimeout(() => {
      this.playJoinAnnouncement().catch(() => {});
    }, 600);

    return this.getStatus();
  }

  leaveChannel() {
    this._stopAnnouncementTimer();
    this._clearAllReceivers();

    try {
      if (this.pcmStream && !this.pcmStream.destroyed) {
        this.pcmStream.destroy();
      }
    } catch (_) {}
    this.pcmStream = null;
    this.resource = null;

    try {
      if (this.player) {
        this.player.stop(true);
      }
    } catch (_) {}

    try {
      if (this.connection && this.connection.state.status !== VoiceConnectionStatus.Destroyed) {
        this.connection.destroy();
      }
    } catch (_) {}

    const prevChannel = this.channelName;
    this.connection = null;
    this.guildId = null;
    this.channelId = null;
    this.guildName = null;
    this.channelName = null;
    this.connectedAt = null;
    this.requestedBy = null;

    if (prevChannel) {
      logger.info(`[SesekoVoice] Bot ses kanalından ayrıldı: #${prevChannel}`);
    }
    this._emitStatus();
    return this.getStatus();
  }

  /**
   * Tarayıcıdan gelen 48kHz Mono 16-bit LE PCM verisini Discord'a aktarır
   */
  writeMonoPcm(monoBuf, { force = false } = {}) {
    if (!this.connection || this.connection.state.status !== VoiceConnectionStatus.Ready) {
      return false;
    }
    // Sunucu tarafı kurumsal anons çalarken mikrofon sesi üstüne binmesin
    if (this.announcementPlaying && !force) {
      return false;
    }
    if (!monoBuf || monoBuf.length < 2) return false;

    this._ensureAudioPipeline();
    if (!this.pcmStream || this.pcmStream.destroyed) return false;

    if (this.pcmStream.readableLength > MAX_BUFFER_BYTES) {
      return false;
    }

    const stereo = monoToStereoInt16(monoBuf);
    this.pcmStream.write(stereo);
    this.packetsIn++;
    this.lastAudioInAt = Date.now();
    return true;
  }

  setOutputVolume(volPercent) {
    const clamped = Math.max(0, Math.min(200, Number(volPercent) || 0));
    this.outputVolume = clamped / 100;
    if (this.resource && this.resource.volume) {
      this.resource.volume.setVolume(this.outputVolume);
    }
    this._emitStatus();
    return clamped;
  }

  listVoiceChannels() {
    const client = getDiscordClient();
    if (!client || !client.isReady()) return [];

    const guilds = [];
    for (const guild of client.guilds.cache.values()) {
      const channels = [];
      for (const ch of guild.channels.cache.values()) {
        if (ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice) {
          const members = [];
          for (const m of ch.members.values()) {
            members.push({
              id: m.id,
              username: m.displayName || m.user.username,
              isBot: Boolean(m.user.bot),
              avatar: m.user.displayAvatarURL({ size: 64, extension: 'png' }),
            });
          }
          channels.push({
            id: ch.id,
            name: ch.name,
            type: ch.type === ChannelType.GuildStageVoice ? 'stage' : 'voice',
            position: ch.rawPosition || 0,
            parentName: ch.parent ? ch.parent.name : null,
            memberCount: members.length,
            members,
          });
        }
      }
      channels.sort((a, b) => (b.memberCount - a.memberCount) || (a.position - b.position));
      guilds.push({
        id: guild.id,
        name: guild.name,
        icon: guild.iconURL({ size: 64, extension: 'png' }) || null,
        channels,
      });
    }
    return guilds;
  }

  getChannelMembers() {
    if (!this.guildId || !this.channelId) return [];
    const client = getDiscordClient();
    if (!client) return [];
    const guild = client.guilds.cache.get(this.guildId);
    if (!guild) return [];
    const ch = guild.channels.cache.get(this.channelId);
    if (!ch || !ch.members) return [];
    return Array.from(ch.members.values()).map((m) => ({
      id: m.id,
      username: m.displayName || m.user.username,
      isBot: Boolean(m.user.bot),
      avatar: m.user.displayAvatarURL({ size: 64, extension: 'png' }),
      speaking: this.speakingUsers.has(m.id),
    }));
  }

  getStatus() {
    const isConnected = Boolean(
      this.connection && this.connection.state.status === VoiceConnectionStatus.Ready
    );
    return {
      connected: isConnected,
      status: this.connection ? this.connection.state.status : 'disconnected',
      guildId: this.guildId,
      guildName: this.guildName,
      channelId: this.channelId,
      channelName: this.channelName,
      connectedAt: this.connectedAt,
      requestedBy: this.requestedBy,
      outputVolume: Math.round(this.outputVolume * 100),
      announcementPlaying: this.announcementPlaying,
      packetsIn: this.packetsIn,
      packetsOut: this.packetsOut,
      lastAudioInAt: this.lastAudioInAt,
      members: isConnected ? this.getChannelMembers() : [],
      speaking: Array.from(this.speakingUsers.values()),
    };
  }
}

const sesekoVoiceBridge = new SesekoVoiceBridge();

module.exports = {
  sesekoVoiceBridge,
  createAccessToken,
  verifyAccessToken,
  fetchAnnouncementMp3,
  ANNOUNCEMENT_TEXT,
};

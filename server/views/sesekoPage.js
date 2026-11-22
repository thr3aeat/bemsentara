'use strict';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderSesekoLoginPage({ reason = '' } = {}) {
  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SesEko — Canlı Discord Ses Köprüsü</title>
  <style>
    :root {
      --bg: #07080f;
      --card: #101322;
      --border: rgba(124, 106, 247, 0.28);
      --accent: #7c6af7;
      --accent-2: #22d3ee;
      --text: #eef1ff;
      --muted: #9aa3c7;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      background: radial-gradient(circle at 20% 15%, rgba(124, 106, 247, 0.22), transparent 45%),
                  radial-gradient(circle at 80% 85%, rgba(34, 211, 238, 0.14), transparent 45%),
                  var(--bg);
      color: var(--text);
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .card {
      width: 100%;
      max-width: 460px;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 24px;
      padding: 36px 30px;
      text-align: center;
      box-shadow: 0 24px 70px rgba(0, 0, 0, 0.55);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      background: rgba(124, 106, 247, 0.14);
      border: 1px solid rgba(124, 106, 247, 0.35);
      color: #c4b5fd;
      padding: 6px 14px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.4px;
      margin-bottom: 18px;
    }
    h1 { font-size: 26px; margin-bottom: 10px; }
    p { color: var(--muted); font-size: 14px; line-height: 1.6; margin-bottom: 22px; }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      width: 100%;
      padding: 14px 20px;
      border-radius: 14px;
      background: linear-gradient(135deg, #5865F2, #7c6af7);
      color: #fff;
      font-weight: 700;
      font-size: 15px;
      text-decoration: none;
      transition: transform 0.15s ease, box-shadow 0.15s ease;
    }
    .btn:hover { transform: translateY(-1px); box-shadow: 0 12px 28px rgba(88, 101, 242, 0.35); }
    .tip {
      margin-top: 20px;
      padding: 14px;
      border-radius: 14px;
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 13px;
      color: var(--muted);
      line-height: 1.5;
    }
    code {
      background: rgba(124, 106, 247, 0.2);
      color: #ddd6fe;
      padding: 2px 7px;
      border-radius: 6px;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">🎙️ SESEKO CANLI SES KÖPRÜSÜ</div>
    <h1>Erişim Doğrulaması</h1>
    <p>${escapeHtml(reason || 'Bot üzerinden Discord ses kanalında canlı konuşabilmek için Discord hesabınızla giriş yapın veya Discord sunucusunda /seseko komutunu kullanın.')}</p>
    <a class="btn" href="/auth/discord">Discord ile Giriş Yap</a>
    <div class="tip">
      💡 <strong>Hızlı Yol:</strong> Discord'da bir ses kanalına girip <code>/seseko</code> yazın; bot anında kanalınıza katılır ve size tek tıkla açılan özel mikrofon bağlantısı verir.
    </div>
  </div>
</body>
</html>`;
}

function renderSesekoPage({ user, token = '', autoMic = false, initialGuildId = '', initialChannelId = '' } = {}) {
  const displayName = escapeHtml(
    (user && (user.discordUsername || user.username)) || 'SesEko Kullanıcısı'
  );
  const safeToken = escapeHtml(token || '');
  const safeGuildId = escapeHtml(initialGuildId || '');
  const safeChannelId = escapeHtml(initialChannelId || '');

  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SesEko 🎙️ — Canlı Discord Ses Köprüsü</title>
  <style>
    :root {
      --bg: #06070d;
      --bg-card: #0e111d;
      --bg-elev: #151a2c;
      --border: rgba(139, 148, 198, 0.16);
      --border-strong: rgba(124, 106, 247, 0.45);
      --accent: #7c6af7;
      --accent-2: #22d3ee;
      --green: #22c55e;
      --red: #ef4444;
      --amber: #f59e0b;
      --text: #eef1ff;
      --muted: #8f99bd;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      background:
        radial-gradient(circle at 12% 10%, rgba(124, 106, 247, 0.18), transparent 40%),
        radial-gradient(circle at 88% 85%, rgba(34, 211, 238, 0.12), transparent 40%),
        var(--bg);
      color: var(--text);
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
      padding: 20px;
    }
    .container {
      max-width: 1080px;
      margin: 0 auto;
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 20px;
      padding: 14px 18px;
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 18px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .brand-icon {
      width: 42px;
      height: 42px;
      border-radius: 12px;
      background: linear-gradient(135deg, #7c6af7, #22d3ee);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 20px;
      box-shadow: 0 8px 24px rgba(124, 106, 247, 0.35);
    }
    .brand h1 { font-size: 18px; font-weight: 800; letter-spacing: 0.2px; }
    .brand small { color: var(--muted); font-size: 12px; display: block; }
    .status-pills {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      background: var(--bg-elev);
      border: 1px solid var(--border);
      color: var(--muted);
    }
    .pill .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--muted);
    }
    .pill.ok { color: #86efac; border-color: rgba(34, 197, 94, 0.4); background: rgba(34, 197, 94, 0.1); }
    .pill.ok .dot { background: var(--green); box-shadow: 0 0 8px var(--green); }
    .pill.warn { color: #fde68a; border-color: rgba(245, 158, 11, 0.4); background: rgba(245, 158, 11, 0.1); }
    .pill.warn .dot { background: var(--amber); }
    .pill.err { color: #fca5a5; border-color: rgba(239, 68, 68, 0.4); background: rgba(239, 68, 68, 0.1); }
    .pill.err .dot { background: var(--red); }

    .grid {
      display: grid;
      grid-template-columns: 1.2fr 0.8fr;
      gap: 18px;
    }
    @media (max-width: 860px) {
      .grid { grid-template-columns: 1fr; }
    }

    .card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 20px;
    }
    .card-title {
      font-size: 14px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.7px;
      color: var(--muted);
      margin-bottom: 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    /* Main Studio Mic Card */
    .mic-stage {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      padding: 12px 0 8px;
    }
    .mic-btn-wrap {
      position: relative;
      margin: 10px 0 18px;
    }
    .mic-ring {
      position: absolute;
      inset: -12px;
      border-radius: 50%;
      border: 2px solid transparent;
      pointer-events: none;
      transition: all 0.2s ease;
    }
    .mic-btn {
      width: 132px;
      height: 132px;
      border-radius: 50%;
      border: 2px solid var(--border-strong);
      background: radial-gradient(circle at 30% 30%, #242b47, #111526);
      color: var(--text);
      font-size: 46px;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 4px;
      transition: transform 0.15s ease, box-shadow 0.2s ease, background 0.2s ease, border-color 0.2s ease;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
    }
    .mic-btn span.lbl {
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.5px;
      text-transform: uppercase;
      color: var(--muted);
    }
    .mic-btn:hover { transform: scale(1.03); }
    .mic-btn.ready {
      border-color: rgba(34, 211, 238, 0.6);
      box-shadow: 0 0 30px rgba(34, 211, 238, 0.18);
    }
    .mic-btn.live {
      background: radial-gradient(circle at 30% 30%, #22c55e, #15803d);
      border-color: #86efac;
      box-shadow: 0 0 42px rgba(34, 197, 94, 0.45);
    }
    .mic-btn.live span.lbl { color: #ecfdf5; }
    .mic-btn.live + .mic-ring {
      border-color: rgba(34, 197, 94, 0.5);
      animation: pulse 1.4s infinite;
    }
    @keyframes pulse {
      0% { transform: scale(1); opacity: 0.85; }
      100% { transform: scale(1.24); opacity: 0; }
    }

    .mode-switch {
      display: inline-flex;
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 4px;
      gap: 4px;
      margin-bottom: 14px;
    }
    .mode-btn {
      border: none;
      background: transparent;
      color: var(--muted);
      padding: 8px 14px;
      border-radius: 9px;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .mode-btn.active {
      background: var(--accent);
      color: #fff;
      box-shadow: 0 4px 14px rgba(124, 106, 247, 0.35);
    }

    .viz-box {
      width: 100%;
      background: #090b14;
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 10px 12px;
      margin-top: 8px;
    }
    canvas#visualizer {
      width: 100%;
      height: 76px;
      display: block;
    }
    .vu-track {
      width: 100%;
      height: 7px;
      background: rgba(255,255,255,0.06);
      border-radius: 999px;
      overflow: hidden;
      margin-top: 8px;
    }
    .vu-fill {
      height: 100%;
      width: 0%;
      background: linear-gradient(90deg, #22c55e, #22d3ee, #f59e0b, #ef4444);
      transition: width 0.05s linear;
    }

    .controls-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
      margin-top: 16px;
    }
    @media (max-width: 560px) {
      .controls-grid { grid-template-columns: 1fr; }
    }
    .ctrl {
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 12px 14px;
    }
    .ctrl label {
      display: flex;
      justify-content: space-between;
      font-size: 12px;
      font-weight: 700;
      color: var(--muted);
      margin-bottom: 8px;
    }
    .ctrl label span { color: var(--text); }
    input[type="range"] {
      width: 100%;
      accent-color: var(--accent);
      cursor: pointer;
    }
    select {
      width: 100%;
      background: #0b0e18;
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px 12px;
      font-size: 13px;
      outline: none;
    }
    select:focus { border-color: var(--accent); }

    .btn-row {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      margin-top: 12px;
    }
    .btn {
      flex: 1;
      min-width: 120px;
      padding: 11px 16px;
      border-radius: 12px;
      border: 1px solid transparent;
      font-weight: 700;
      font-size: 13px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      transition: all 0.15s ease;
    }
    .btn-primary { background: linear-gradient(135deg, #7c6af7, #5865F2); color: #fff; }
    .btn-primary:hover { filter: brightness(1.08); }
    .btn-danger { background: rgba(239, 68, 68, 0.14); border-color: rgba(239, 68, 68, 0.4); color: #fca5a5; }
    .btn-danger:hover { background: rgba(239, 68, 68, 0.25); }
    .btn-ghost { background: var(--bg-elev); border-color: var(--border); color: var(--text); }
    .btn-ghost:hover { border-color: var(--border-strong); }
    .btn:disabled { opacity: 0.45; cursor: not-allowed; }

    .toggle-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 12px;
      background: var(--bg-elev);
      border: 1px solid var(--border);
      border-radius: 12px;
      margin-top: 10px;
      font-size: 13px;
    }
    .toggle-row input[type="checkbox"] {
      width: 18px;
      height: 18px;
      accent-color: var(--accent);
      cursor: pointer;
    }

    .members-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-height: 250px;
      overflow-y: auto;
    }
    .member-item {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 10px;
      border-radius: 12px;
      background: var(--bg-elev);
      border: 1px solid var(--border);
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .member-item.speaking {
      border-color: var(--green);
      box-shadow: 0 0 14px rgba(34, 197, 94, 0.25);
    }
    .member-item img {
      width: 30px;
      height: 30px;
      border-radius: 50%;
      object-fit: cover;
      border: 2px solid transparent;
    }
    .member-item.speaking img { border-color: var(--green); }
    .member-name { font-size: 13px; font-weight: 600; flex: 1; }
    .tag-bot {
      font-size: 10px;
      font-weight: 800;
      padding: 2px 6px;
      border-radius: 6px;
      background: rgba(88, 101, 242, 0.25);
      color: #a5b4fc;
    }

    .alert {
      margin-bottom: 14px;
      padding: 12px 14px;
      border-radius: 12px;
      font-size: 13px;
      display: none;
    }
    .alert.show { display: block; }
    .alert.err { background: rgba(239, 68, 68, 0.14); border: 1px solid rgba(239, 68, 68, 0.35); color: #fecaca; }
    .alert.info { background: rgba(34, 211, 238, 0.12); border: 1px solid rgba(34, 211, 238, 0.35); color: #cffafe; }
    .hint {
      font-size: 12px;
      color: var(--muted);
      margin-top: 8px;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="topbar">
      <div class="brand">
        <div class="brand-icon">🎙️</div>
        <div>
          <h1>SesEko Canlı Ses Köprüsü</h1>
          <small>Hoş geldin, ${displayName} • Siteden konuş, Discord'dan canlı çıksın</small>
        </div>
      </div>
      <div class="status-pills">
        <div id="pillWs" class="pill warn"><span class="dot"></span><span>Sunucu: Bağlanıyor</span></div>
        <div id="pillVoice" class="pill"><span class="dot"></span><span>Bot: Seste Değil</span></div>
        <div id="pillPing" class="pill"><span>⚡ -- ms</span></div>
      </div>
    </div>

    <div id="alertBox" class="alert"></div>

    <div class="grid">
      <!-- Sol: Mikrofon & Canlı Yayın Stüdyosu -->
      <div class="card">
        <div class="card-title">
          <span>Canlı Mikrofon Stüdyosu</span>
          <span id="micPermLabel" style="font-size:12px;color:#22d3ee;">Mikrofon Hazır Değil</span>
        </div>

        <div class="mic-stage">
          <div class="mode-switch">
            <button id="modeOpen" class="mode-btn active" type="button">🟢 Açık Mikrofon</button>
            <button id="modePtt" class="mode-btn" type="button">⌨️ Bas-Konuş (Space)</button>
          </div>

          <div class="mic-btn-wrap">
            <button id="micMainBtn" class="mic-btn" type="button" title="Mikrofonu Aç / Konuş">
              <span id="micEmoji">🎙️</span>
              <span id="micBtnLabel" class="lbl">MİKROFONU AÇ</span>
            </button>
            <div class="mic-ring"></div>
          </div>

          <div id="micHint" class="hint">Başlamak için yukarıdaki mikrofon butonuna tıklayıp izin verin.</div>

          <div class="viz-box">
            <canvas id="visualizer" width="600" height="76"></canvas>
            <div class="vu-track"><div id="vuFill" class="vu-fill"></div></div>
          </div>
        </div>

        <div class="controls-grid">
          <div class="ctrl">
            <label>Mikrofon Cihazı</label>
            <select id="micDeviceSelect">
              <option value="">Varsayılan Mikrofon</option>
            </select>
          </div>
          <div class="ctrl">
            <label>Mikrofon Kazancı (Gain) <span id="gainVal">100%</span></label>
            <input id="micGainRange" type="range" min="20" max="250" value="100" />
          </div>
          <div class="ctrl">
            <label>Bot Çıkış Sesi (Discord) <span id="botVolVal">100%</span></label>
            <input id="botVolRange" type="range" min="0" max="200" value="100" />
          </div>
          <div class="ctrl">
            <label>Discord Dinleme Sesi <span id="listenVolVal">100%</span></label>
            <input id="listenVolRange" type="range" min="0" max="200" value="100" />
          </div>
        </div>

        <div class="toggle-row">
          <span>🎧 Discord Ses Kanalını Tarayıcıdan Dinle (Çift Yönlü Konuşma)</span>
          <input id="listenToggle" type="checkbox" checked />
        </div>
        <div class="toggle-row">
          <span>🔇 Gürültü & Yankı Engelleme (Noise Suppression / AEC)</span>
          <input id="nsToggle" type="checkbox" checked />
        </div>
      </div>

      <!-- Sağ: Discord Kanal Kontrolü & Canlı Katılımcılar -->
      <div style="display:flex;flex-direction:column;gap:18px;">
        <div class="card">
          <div class="card-title">
            <span>Discord Ses Kanalı</span>
            <button id="refreshChannelsBtn" class="btn btn-ghost" style="flex:0;min-width:auto;padding:5px 10px;font-size:11px;" type="button">🔄 Yenile</button>
          </div>

          <div style="display:flex;flex-direction:column;gap:10px;">
            <div>
              <label style="font-size:12px;color:var(--muted);display:block;margin-bottom:6px;">Sunucu</label>
              <select id="guildSelect">
                <option value="">Yükleniyor...</option>
              </select>
            </div>
            <div>
              <label style="font-size:12px;color:var(--muted);display:block;margin-bottom:6px;">Ses Kanalı</label>
              <select id="channelSelect">
                <option value="">Önce sunucu seçin...</option>
              </select>
            </div>
          </div>

          <div class="btn-row">
            <button id="joinBtn" class="btn btn-primary" type="button">🔊 Botu Sese Sok</button>
            <button id="leaveBtn" class="btn btn-danger" type="button" disabled>🔇 Sesten Çıkar</button>
          </div>
          <div id="activeChannelInfo" class="hint" style="margin-top:10px;">Bot şu an herhangi bir ses kanalında değil.</div>
        </div>

        <div class="card" style="flex:1;">
          <div class="card-title">
            <span>Kanaldaki Kişiler</span>
            <span id="memberCountLabel" style="font-size:12px;color:var(--text);">0 kişi</span>
          </div>
          <div id="membersList" class="members-list">
            <div class="hint">Bot bir ses kanalına katıldığında odadaki kişiler ve o an konuşanlar burada canlı görünür.</div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <script>
  (() => {
    const TOKEN = ${JSON.stringify(safeToken)};
    const AUTO_MIC = ${autoMic ? 'true' : 'false'};
    const INITIAL_GUILD_ID = ${JSON.stringify(safeGuildId)};
    const INITIAL_CHANNEL_ID = ${JSON.stringify(safeChannelId)};

    // DOM Elements
    const pillWs = document.getElementById('pillWs');
    const pillVoice = document.getElementById('pillVoice');
    const pillPing = document.getElementById('pillPing');
    const alertBox = document.getElementById('alertBox');
    const micPermLabel = document.getElementById('micPermLabel');
    const micMainBtn = document.getElementById('micMainBtn');
    const micEmoji = document.getElementById('micEmoji');
    const micBtnLabel = document.getElementById('micBtnLabel');
    const micHint = document.getElementById('micHint');
    const modeOpenBtn = document.getElementById('modeOpen');
    const modePttBtn = document.getElementById('modePtt');
    const micDeviceSelect = document.getElementById('micDeviceSelect');
    const micGainRange = document.getElementById('micGainRange');
    const gainVal = document.getElementById('gainVal');
    const botVolRange = document.getElementById('botVolRange');
    const botVolVal = document.getElementById('botVolVal');
    const listenVolRange = document.getElementById('listenVolRange');
    const listenVolVal = document.getElementById('listenVolVal');
    const listenToggle = document.getElementById('listenToggle');
    const nsToggle = document.getElementById('nsToggle');
    const guildSelect = document.getElementById('guildSelect');
    const channelSelect = document.getElementById('channelSelect');
    const refreshChannelsBtn = document.getElementById('refreshChannelsBtn');
    const joinBtn = document.getElementById('joinBtn');
    const leaveBtn = document.getElementById('leaveBtn');
    const activeChannelInfo = document.getElementById('activeChannelInfo');
    const membersList = document.getElementById('membersList');
    const memberCountLabel = document.getElementById('memberCountLabel');
    const vuFill = document.getElementById('vuFill');
    const vizCanvas = document.getElementById('visualizer');
    const vizCtx = vizCanvas.getContext('2d');

    // State
    let ws = null;
    let wsConnected = false;
    let botVoiceStatus = { connected: false, members: [] };
    let guildsCache = [];
    let speakingMap = new Map();

    // Audio Capture State
    let micStream = null;
    let captureCtx = null;
    let analyserNode = null;
    let workletNode = null;
    let scriptNode = null;
    let micInitialized = false;
    let talkMode = 'open'; // 'open' | 'ptt'
    let openMicActive = false;
    let pttPressed = false;
    let micGain = 1.0;

    // Audio Playback State (Discord -> Browser)
    let playCtx = null;
    let playGainNode = null;
    let nextPlayTime = 0;

    function showAlert(msg, type = 'err') {
      if (!msg) {
        alertBox.className = 'alert';
        alertBox.textContent = '';
        return;
      }
      alertBox.className = 'alert show ' + type;
      alertBox.textContent = msg;
    }

    function isTransmitting() {
      if (!micInitialized) return false;
      return talkMode === 'open' ? openMicActive : pttPressed;
    }

    function updateMicUI() {
      const live = isTransmitting();
      micMainBtn.classList.remove('ready', 'live');
      if (live) {
        micMainBtn.classList.add('live');
        micEmoji.textContent = '🔴';
        micBtnLabel.textContent = talkMode === 'open' ? 'CANLI YAYINDA' : 'KONUŞUYOR';
        micPermLabel.textContent = botVoiceStatus.connected ? 'Discord\\'a Aktarılıyor' : 'Mikrofon Açık (Bot Seste Değil)';
        micPermLabel.style.color = '#86efac';
      } else if (micInitialized) {
        micMainBtn.classList.add('ready');
        micEmoji.textContent = '🎙️';
        micBtnLabel.textContent = talkMode === 'open' ? 'KONUŞMAYI BAŞLAT' : 'BASILI TUT / SPACE';
        micPermLabel.textContent = 'Mikrofon Hazır (Sessiz)';
        micPermLabel.style.color = '#22d3ee';
      } else {
        micEmoji.textContent = '🎙️';
        micBtnLabel.textContent = 'MİKROFONU AÇ';
        micPermLabel.textContent = 'Mikrofon İzni Bekleniyor';
        micPermLabel.style.color = '#f59e0b';
      }

      if (talkMode === 'open') {
        micHint.textContent = micInitialized
          ? (openMicActive ? 'Konuşuyorsunuz — sesiniz doğrudan Discord botundan çıkıyor.' : 'Mikrofon hazır. Konuşmak için butona tıklayın.')
          : 'Mikrofon izni vermek ve konuşmaya başlamak için butona tıklayın.';
      } else {
        micHint.textContent = micInitialized
          ? 'Konuşmak için klavyeden SPACE tuşuna veya mikrofon butonuna basılı tutun.'
          : 'Önce butona tıklayıp mikrofon izni verin, sonra Space ile Bas-Konuş yapın.';
      }

      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'micState', active: live }));
      }
    }

    function updateVoiceStatusUI(st) {
      botVoiceStatus = st || { connected: false, members: [] };
      if (botVoiceStatus.connected) {
        pillVoice.className = 'pill ok';
        pillVoice.innerHTML = '<span class="dot"></span><span>Bot: #' + escapeHtml(botVoiceStatus.channelName || 'Seste') + '</span>';
        activeChannelInfo.textContent = '✅ Bot şu an ' + (botVoiceStatus.guildName || '') + ' / #' + (botVoiceStatus.channelName || '') + ' kanalında canlı bağlı.';
        leaveBtn.disabled = false;
        if (typeof botVoiceStatus.outputVolume === 'number') {
          botVolRange.value = botVoiceStatus.outputVolume;
          botVolVal.textContent = botVoiceStatus.outputVolume + '%';
        }
      } else {
        pillVoice.className = 'pill';
        pillVoice.innerHTML = '<span class="dot"></span><span>Bot: Seste Değil</span>';
        activeChannelInfo.textContent = 'Bot şu an herhangi bir ses kanalında değil. Yukarıdan kanal seçip "Botu Sese Sok" deyin.';
        leaveBtn.disabled = true;
      }
      renderMembers();
      updateMicUI();
    }

    function escapeHtml(s) {
      return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    }

    function renderMembers() {
      const members = (botVoiceStatus && botVoiceStatus.members) || [];
      memberCountLabel.textContent = members.length + ' kişi';
      if (!members.length) {
        membersList.innerHTML = '<div class="hint">Bot bir ses kanalına katıldığında odadaki kişiler burada canlı görünür.</div>';
        return;
      }
      membersList.innerHTML = members.map((m) => {
        const isSpk = speakingMap.get(m.id) || m.speaking;
        return '<div class="member-item ' + (isSpk ? 'speaking' : '') + '">' +
          '<img src="' + escapeHtml(m.avatar || '/public/assets/mascot.png') + '" alt="" />' +
          '<span class="member-name">' + escapeHtml(m.username) + '</span>' +
          (m.isBot ? '<span class="tag-bot">BOT</span>' : '') +
          (isSpk ? '<span style="font-size:12px;color:#86efac;font-weight:700;">🗣️</span>' : '') +
          '</div>';
      }).join('');
    }

    // ── Discord -> Browser PCM Playback ──────────────────────────────────────
    function ensurePlaybackContext() {
      if (!playCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        playCtx = new AC({ sampleRate: 48000 });
        playGainNode = playCtx.createGain();
        playGainNode.gain.value = Number(listenVolRange.value) / 100;
        playGainNode.connect(playCtx.destination);
      }
      if (playCtx.state === 'suspended') {
        playCtx.resume().catch(() => {});
      }
    }

    function playIncomingPcm(arrayBuffer) {
      if (!listenToggle.checked) return;
      ensurePlaybackContext();
      if (!playCtx || playCtx.state !== 'running') return;

      const int16 = new Int16Array(arrayBuffer);
      if (!int16.length) return;

      const float32 = new Float32Array(int16.length);
      for (let i = 0; i < int16.length; i++) {
        float32[i] = int16[i] / 32768;
      }

      const audioBuf = playCtx.createBuffer(1, float32.length, 48000);
      audioBuf.copyToChannel(float32, 0);

      const src = playCtx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(playGainNode);

      const now = playCtx.currentTime;
      if (nextPlayTime < now || nextPlayTime > now + 0.35) {
        nextPlayTime = now + 0.03;
      }
      src.start(nextPlayTime);
      nextPlayTime += audioBuf.duration;
    }

    let announcementStreamTimer = null;

    async function streamAnnouncementViaClient() {
      if (announcementStreamTimer) {
        clearInterval(announcementStreamTimer);
        announcementStreamTimer = null;
      }
      if (!ws || ws.readyState !== 1) return;
      ensurePlaybackContext();

      const headers = TOKEN ? { 'X-Seseko-Token': TOKEN } : {};
      const res = await fetch('/api/seseko/announcement.mp3', { headers });
      if (!res.ok) return;
      const mp3Buf = await res.arrayBuffer();

      const AC = window.AudioContext || window.webkitAudioContext;
      const decodeCtx = playCtx || new AC({ sampleRate: 48000 });
      const decoded = await decodeCtx.decodeAudioData(mp3Buf.slice(0));

      // 48kHz Mono Int16LE PCM'e dönüştür (resample destekli)
      const srcData = decoded.getChannelData(0);
      const ratio = decoded.sampleRate / 48000;
      const outLen = Math.floor(srcData.length / ratio);
      const pcmAll = new Int16Array(outLen);
      for (let j = 0; j < outLen; j++) {
        const pos = j * ratio;
        const i0 = Math.floor(pos);
        const i1 = Math.min(i0 + 1, srcData.length - 1);
        const frac = pos - i0;
        let s = srcData[i0] * (1 - frac) + srcData[i1] * frac;
        if (s > 1) s = 1; else if (s < -1) s = -1;
        pcmAll[j] = s < 0 ? s * 32768 : s * 32767;
      }

      // 20ms (960 sample) paketlerle WebSocket üzerinden Discord'a aktar
      const frameSize = 960;
      let offset = 0;
      announcementStreamTimer = setInterval(() => {
        if (!ws || ws.readyState !== 1 || offset >= pcmAll.length) {
          clearInterval(announcementStreamTimer);
          announcementStreamTimer = null;
          return;
        }
        const end = Math.min(offset + frameSize, pcmAll.length);
        const chunk = new Int16Array(frameSize);
        chunk.set(pcmAll.subarray(offset, end));
        ws.send(chunk.buffer);
        offset = end;
      }, 20);
    }

    // ── WebSocket Connection ─────────────────────────────────────────────────
    function connectWS() {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const qs = TOKEN ? ('?token=' + encodeURIComponent(TOKEN)) : '';
      const wsUrl = proto + '//' + location.host + '/ws/seseko' + qs;

      pillWs.className = 'pill warn';
      pillWs.innerHTML = '<span class="dot"></span><span>Sunucu: Bağlanıyor</span>';

      ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';

      ws.onopen = () => {
        wsConnected = true;
        pillWs.className = 'pill ok';
        pillWs.innerHTML = '<span class="dot"></span><span>Sunucu: Canlı</span>';
        showAlert('');
        ws.send(JSON.stringify({ type: 'listen', enabled: listenToggle.checked }));
        sendPing();
      };

      ws.onmessage = (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          playIncomingPcm(ev.data);
          return;
        }
        let msg = null;
        try { msg = JSON.parse(ev.data); } catch (_) { return; }
        if (!msg) return;

        if (msg.type === 'welcome' && msg.status) {
          updateVoiceStatusUI(msg.status);
        } else if (msg.type === 'status' && msg.data) {
          updateVoiceStatusUI(msg.data);
        } else if (msg.type === 'speaking' && msg.data) {
          speakingMap.set(msg.data.userId, Boolean(msg.data.speaking));
          renderMembers();
        } else if (msg.type === 'pong' && msg.t) {
          const rtt = Math.max(1, Date.now() - msg.t);
          pillPing.innerHTML = '<span>⚡ ' + rtt + ' ms</span>';
        } else if (msg.type === 'announcement') {
          showAlert('📢 Sesli Anons: ' + (msg.text || ''), 'info');
          if (msg.playViaClient) {
            streamAnnouncementViaClient().catch(() => {});
          }
        } else if (msg.type === 'error' && msg.message) {
          showAlert('⚠️ ' + msg.message, 'err');
        }
      };

      ws.onclose = () => {
        wsConnected = false;
        pillWs.className = 'pill err';
        pillWs.innerHTML = '<span class="dot"></span><span>Sunucu: Koptu</span>';
        setTimeout(connectWS, 2500);
      };

      ws.onerror = () => {};
    }

    function sendPing() {
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'ping', t: Date.now() }));
      }
    }
    setInterval(sendPing, 5000);

    // ── Channels API ─────────────────────────────────────────────────────────
    async function loadChannels() {
      try {
        const headers = TOKEN ? { 'X-Seseko-Token': TOKEN } : {};
        const res = await fetch('/api/seseko/channels', { headers });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Kanallar alınamadı.');
        }
        guildsCache = data.guilds || [];
        renderGuildOptions(data.status);
        if (data.status) updateVoiceStatusUI(data.status);
      } catch (err) {
        showAlert('⚠️ ' + err.message, 'err');
      }
    }

    function renderGuildOptions(status) {
      const targetGuild = (status && status.guildId) || INITIAL_GUILD_ID || guildSelect.value;
      guildSelect.innerHTML = '';
      if (!guildsCache.length) {
        guildSelect.innerHTML = '<option value="">Bot henüz sunuculara bağlı değil</option>';
        channelSelect.innerHTML = '<option value="">Ses kanalı yok</option>';
        return;
      }
      for (const g of guildsCache) {
        const opt = document.createElement('option');
        opt.value = g.id;
        opt.textContent = g.name + ' (' + g.channels.length + ' ses kanalı)';
        if (g.id === targetGuild) opt.selected = true;
        guildSelect.appendChild(opt);
      }
      renderChannelOptions(status);
    }

    function renderChannelOptions(status) {
      const gid = guildSelect.value;
      const guild = guildsCache.find((g) => g.id === gid);
      const targetChannel = (status && status.channelId) || INITIAL_CHANNEL_ID || channelSelect.value;
      channelSelect.innerHTML = '';
      if (!guild || !guild.channels.length) {
        channelSelect.innerHTML = '<option value="">Bu sunucuda ses kanalı yok</option>';
        return;
      }
      for (const ch of guild.channels) {
        const opt = document.createElement('option');
        opt.value = ch.id;
        const icon = ch.type === 'stage' ? '🎭' : '🔊';
        const cnt = ch.memberCount ? (' [' + ch.memberCount + ' kişi]') : '';
        opt.textContent = icon + ' ' + ch.name + cnt;
        if (ch.id === targetChannel) opt.selected = true;
        channelSelect.appendChild(opt);
      }
    }

    guildSelect.addEventListener('change', () => renderChannelOptions());
    refreshChannelsBtn.addEventListener('click', loadChannels);

    joinBtn.addEventListener('click', async () => {
      const guildId = guildSelect.value;
      const channelId = channelSelect.value;
      if (!guildId || !channelId) {
        showAlert('Lütfen önce bir sunucu ve ses kanalı seçin.', 'err');
        return;
      }
      ensurePlaybackContext();
      joinBtn.disabled = true;
      joinBtn.textContent = '⏳ Bağlanıyor...';
      showAlert('');
      try {
        const headers = { 'Content-Type': 'application/json' };
        if (TOKEN) headers['X-Seseko-Token'] = TOKEN;
        const res = await fetch('/api/seseko/join', {
          method: 'POST',
          headers,
          body: JSON.stringify({ guildId, channelId }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Sese bağlanılamadı.');
        updateVoiceStatusUI(data.status);
        showAlert('✅ Bot ses kanalına katıldı! Şimdi mikrofonu açıp konuşabilirsiniz.', 'info');
      } catch (err) {
        showAlert('⚠️ ' + err.message, 'err');
      } finally {
        joinBtn.disabled = false;
        joinBtn.textContent = '🔊 Botu Sese Sok';
      }
    });

    leaveBtn.addEventListener('click', async () => {
      leaveBtn.disabled = true;
      try {
        const headers = { 'Content-Type': 'application/json' };
        if (TOKEN) headers['X-Seseko-Token'] = TOKEN;
        const res = await fetch('/api/seseko/leave', { method: 'POST', headers });
        const data = await res.json();
        if (data.status) updateVoiceStatusUI(data.status);
      } catch (err) {
        showAlert('⚠️ ' + err.message, 'err');
      }
    });

    // ── Microphone Capture (AudioWorklet + 48kHz Resampler -> WS Binary) ─────
    async function populateMicDevices() {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
        const devices = await navigator.mediaDevices.enumerateDevices();
        const inputs = devices.filter((d) => d.kind === 'audioinput');
        const current = micDeviceSelect.value;
        micDeviceSelect.innerHTML = '<option value="">Varsayılan Mikrofon</option>';
        for (const d of inputs) {
          const opt = document.createElement('option');
          opt.value = d.deviceId;
          opt.textContent = d.label || ('Mikrofon ' + d.deviceId.slice(0, 6));
          if (d.deviceId === current) opt.selected = true;
          micDeviceSelect.appendChild(opt);
        }
      } catch (_) {}
    }

    function stopMicrophone() {
      try { if (workletNode) workletNode.disconnect(); } catch (_) {}
      try { if (scriptNode) scriptNode.disconnect(); } catch (_) {}
      try { if (captureCtx) captureCtx.close(); } catch (_) {}
      try { if (micStream) micStream.getTracks().forEach((t) => t.stop()); } catch (_) {}
      workletNode = null;
      scriptNode = null;
      captureCtx = null;
      analyserNode = null;
      micStream = null;
      micInitialized = false;
      openMicActive = false;
      pttPressed = false;
      updateMicUI();
    }

    function createPcmWorkletUrl() {
      const code = \`
        class SesekoCaptureProcessor extends AudioWorkletProcessor {
          constructor(options) {
            super();
            this.inRate = sampleRate;
            this.outRate = 48000;
            this.frameSize = 960; // 20ms @ 48kHz
            this.outBuf = new Int16Array(this.frameSize);
            this.outIdx = 0;
            this.gain = 1.0;
            this.active = false;
            this.port.onmessage = (e) => {
              if (e.data && typeof e.data.gain === 'number') this.gain = e.data.gain;
              if (e.data && typeof e.data.active === 'boolean') this.active = e.data.active;
            };
          }
          process(inputs) {
            const input = inputs[0] && inputs[0][0];
            if (!input || !this.active) return true;
            const ratio = this.inRate / this.outRate;
            if (Math.abs(ratio - 1) < 0.001) {
              for (let i = 0; i < input.length; i++) {
                let s = input[i] * this.gain;
                if (s > 1) s = 1; else if (s < -1) s = -1;
                this.outBuf[this.outIdx++] = s < 0 ? s * 32768 : s * 32767;
                if (this.outIdx >= this.frameSize) {
                  const chunk = this.outBuf.slice(0);
                  this.port.postMessage(chunk.buffer, [chunk.buffer]);
                  this.outIdx = 0;
                }
              }
            } else {
              const outLen = Math.floor(input.length / ratio);
              for (let j = 0; j < outLen; j++) {
                const pos = j * ratio;
                const i0 = Math.floor(pos);
                const i1 = Math.min(i0 + 1, input.length - 1);
                const frac = pos - i0;
                let s = (input[i0] * (1 - frac) + input[i1] * frac) * this.gain;
                if (s > 1) s = 1; else if (s < -1) s = -1;
                this.outBuf[this.outIdx++] = s < 0 ? s * 32768 : s * 32767;
                if (this.outIdx >= this.frameSize) {
                  const chunk = this.outBuf.slice(0);
                  this.port.postMessage(chunk.buffer, [chunk.buffer]);
                  this.outIdx = 0;
                }
              }
            }
            return true;
          }
        }
        registerProcessor('seseko-capture-processor', SesekoCaptureProcessor);
      \`;
      return URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
    }

    function syncWorkletParams() {
      if (workletNode) {
        workletNode.port.postMessage({ gain: micGain, active: isTransmitting() });
      }
    }

    async function initMicrophone(startLive = true) {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showAlert('⚠️ Tarayıcınız mikrofon erişimini engelliyor. Lütfen HTTPS veya localhost üzerinden açın.', 'err');
        return false;
      }

      ensurePlaybackContext();
      stopMicrophone();

      try {
        const audioConstraints = {
          echoCancellation: nsToggle.checked,
          noiseSuppression: nsToggle.checked,
          autoGainControl: nsToggle.checked,
          channelCount: 1,
        };
        if (micDeviceSelect.value) {
          audioConstraints.deviceId = { exact: micDeviceSelect.value };
        }

        micStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
        await populateMicDevices();

        const AC = window.AudioContext || window.webkitAudioContext;
        captureCtx = new AC({ sampleRate: 48000 });
        if (captureCtx.state === 'suspended') {
          await captureCtx.resume();
        }

        const source = captureCtx.createMediaStreamSource(micStream);
        analyserNode = captureCtx.createAnalyser();
        analyserNode.fftSize = 256;
        source.connect(analyserNode);

        if (captureCtx.audioWorklet) {
          const url = createPcmWorkletUrl();
          await captureCtx.audioWorklet.addModule(url);
          URL.revokeObjectURL(url);
          workletNode = new AudioWorkletNode(captureCtx, 'seseko-capture-processor');
          workletNode.port.onmessage = (e) => {
            if (ws && ws.readyState === 1 && isTransmitting()) {
              ws.send(e.data);
            }
          };
          source.connect(workletNode);
          // Worklet'in aktif kalması için sessiz sink'e bağla
          const muteGain = captureCtx.createGain();
          muteGain.gain.value = 0;
          workletNode.connect(muteGain);
          muteGain.connect(captureCtx.destination);
        } else {
          // ScriptProcessor fallback
          scriptNode = captureCtx.createScriptProcessor(2048, 1, 1);
          const inRate = captureCtx.sampleRate;
          const ratio = inRate / 48000;
          scriptNode.onaudioprocess = (ev) => {
            if (!ws || ws.readyState !== 1 || !isTransmitting()) return;
            const input = ev.inputBuffer.getChannelData(0);
            const outLen = Math.floor(input.length / ratio);
            const pcm = new Int16Array(outLen);
            for (let j = 0; j < outLen; j++) {
              const idx = Math.min(input.length - 1, Math.floor(j * ratio));
              let s = input[idx] * micGain;
              if (s > 1) s = 1; else if (s < -1) s = -1;
              pcm[j] = s < 0 ? s * 32768 : s * 32767;
            }
            ws.send(pcm.buffer);
          };
          source.connect(scriptNode);
          const muteGain = captureCtx.createGain();
          muteGain.gain.value = 0;
          scriptNode.connect(muteGain);
          muteGain.connect(captureCtx.destination);
        }

        micInitialized = true;
        openMicActive = talkMode === 'open' ? startLive : false;
        syncWorkletParams();
        updateMicUI();
        showAlert('');
        return true;
      } catch (err) {
        showAlert('⚠️ Mikrofon izni alınamadı: ' + (err.message || err.name), 'err');
        updateMicUI();
        return false;
      }
    }

    // ── Visualizer Loop ──────────────────────────────────────────────────────
    function drawVisualizer() {
      requestAnimationFrame(drawVisualizer);
      const w = vizCanvas.width;
      const h = vizCanvas.height;
      vizCtx.clearRect(0, 0, w, h);

      if (!analyserNode || !micInitialized) {
        vizCtx.strokeStyle = 'rgba(124, 106, 247, 0.25)';
        vizCtx.lineWidth = 2;
        vizCtx.beginPath();
        vizCtx.moveTo(0, h / 2);
        vizCtx.lineTo(w, h / 2);
        vizCtx.stroke();
        vuFill.style.width = '0%';
        return;
      }

      const data = new Uint8Array(analyserNode.frequencyBinCount);
      analyserNode.getByteTimeDomainData(data);

      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / data.length);
      const pct = Math.min(100, Math.round(rms * 280));
      vuFill.style.width = (isTransmitting() ? pct : Math.round(pct * 0.35)) + '%';

      vizCtx.lineWidth = 2.5;
      vizCtx.strokeStyle = isTransmitting() ? '#22c55e' : '#7c6af7';
      vizCtx.beginPath();
      const slice = w / data.length;
      let x = 0;
      for (let i = 0; i < data.length; i++) {
        const v = data[i] / 128.0;
        const y = (v * h) / 2;
        if (i === 0) vizCtx.moveTo(x, y);
        else vizCtx.lineTo(x, y);
        x += slice;
      }
      vizCtx.lineTo(w, h / 2);
      vizCtx.stroke();
    }
    drawVisualizer();

    // ── UI Interactions ──────────────────────────────────────────────────────
    micMainBtn.addEventListener('click', async () => {
      ensurePlaybackContext();
      if (!micInitialized) {
        await initMicrophone(talkMode === 'open');
        return;
      }
      if (talkMode === 'open') {
        openMicActive = !openMicActive;
        syncWorkletParams();
        updateMicUI();
      }
    });

    // PTT Pointer Events
    micMainBtn.addEventListener('pointerdown', () => {
      if (talkMode === 'ptt' && micInitialized) {
        pttPressed = true;
        syncWorkletParams();
        updateMicUI();
      }
    });
    window.addEventListener('pointerup', () => {
      if (pttPressed) {
        pttPressed = false;
        syncWorkletParams();
        updateMicUI();
      }
    });

    // PTT Spacebar
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && talkMode === 'ptt' && micInitialized && !e.repeat) {
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
        e.preventDefault();
        pttPressed = true;
        syncWorkletParams();
        updateMicUI();
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space' && pttPressed) {
        e.preventDefault();
        pttPressed = false;
        syncWorkletParams();
        updateMicUI();
      }
    });

    modeOpenBtn.addEventListener('click', () => {
      talkMode = 'open';
      modeOpenBtn.classList.add('active');
      modePttBtn.classList.remove('active');
      pttPressed = false;
      syncWorkletParams();
      updateMicUI();
    });
    modePttBtn.addEventListener('click', () => {
      talkMode = 'ptt';
      modePttBtn.classList.add('active');
      modeOpenBtn.classList.remove('active');
      openMicActive = false;
      syncWorkletParams();
      updateMicUI();
    });

    micGainRange.addEventListener('input', () => {
      const v = Number(micGainRange.value);
      gainVal.textContent = v + '%';
      micGain = v / 100;
      syncWorkletParams();
    });

    botVolRange.addEventListener('input', () => {
      const v = Number(botVolRange.value);
      botVolVal.textContent = v + '%';
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'volume', value: v }));
      }
    });

    listenVolRange.addEventListener('input', () => {
      const v = Number(listenVolRange.value);
      listenVolVal.textContent = v + '%';
      if (playGainNode) playGainNode.gain.value = v / 100;
    });

    listenToggle.addEventListener('change', () => {
      if (listenToggle.checked) ensurePlaybackContext();
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'listen', enabled: listenToggle.checked }));
      }
    });

    micDeviceSelect.addEventListener('change', () => {
      if (micInitialized) initMicrophone(openMicActive);
    });
    nsToggle.addEventListener('change', () => {
      if (micInitialized) initMicrophone(openMicActive);
    });

    // Boot
    connectWS();
    loadChannels();
    updateMicUI();

    // /seseko komutundan veya doğrudan izinle geldiyse mikrofon iznini iste
    if (AUTO_MIC) {
      setTimeout(() => { initMicrophone(true); }, 350);
    } else if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: 'microphone' }).then((st) => {
        if (st.state === 'granted') {
          initMicrophone(false);
        }
      }).catch(() => {});
    }
  })();
  </script>
</body>
</html>`;
}

module.exports = {
  renderSesekoPage,
  renderSesekoLoginPage,
};

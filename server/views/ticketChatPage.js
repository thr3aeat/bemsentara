'use strict';

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const MODE_INFO = {
  web: { label: '🌐 Web Sohbeti', desc: 'Konuşma burada. Yetkili yazdığında sitede değilsen Discord DM ile haber veririz.' },
  dm: { label: '💬 DM Ticket', desc: 'Mesajlar Discord DM üzerinden akıyor; burada da görebilir ve yazabilirsin.' },
  server: { label: '🖥️ Sunucu Ticket', desc: 'Discord sunucusundaki ticket kanalını görebiliyorsun.' }
};

const QUICK_CHIPS = {
  reklam: ['İtemSatış linkini ne zaman alabilirim?', 'Robux (2x) ile ödeme nasıl işliyor?', 'Paket kapsamı ve yayın tarihi hakkında bilgi alabilir miyim?', 'Faturalı / kurumsal ödeme mümkün mü?'],
  transfer: ['Başvurum ne zaman değerlendirilir?', 'Hangi kanıtları göndermeliyim?', 'Denk rütbe nasıl belirleniyor?'],
  default: ['Talebimin durumu nedir?', 'Ek bilgi / kanıt göndermek istiyorum.', 'Bir yetkiliyle görüşmek istiyorum.']
};

function parseReklamDetails(description) {
  const text = String(description || '');
  const pick = (label) => {
    const m = text.match(new RegExp(label + '\\s*:\\s*([^\\n]+)'));
    return m ? m[1].trim() : '';
  };
  return {
    pkg: pick('Seçilen Paket'),
    pay: pick('Ödeme Yöntemi Tercihi'),
    community: pick('Topluluk / Proje'),
    link: pick('Tanıtım Bağlantısı'),
    budget: pick('Bütçe Tercihi')
  };
}

function renderReklamPanel(ticket) {
  const d = parseReklamDetails(ticket.description);
  const staff = !!ticket.staffJoined;
  const closed = ticket.status === 'closed';
  const steps = [
    { t: 'Talep alındı', done: true },
    { t: 'Teklif & kapsam onayı', done: staff || closed, active: !staff && !closed },
    { t: 'Ödeme', done: closed, active: staff && !closed },
    { t: 'Yayın & rapor', done: closed }
  ];
  const row = (k, v) => v ? `<div class="rk-row"><span>${k}</span><strong>${esc(v)}</strong></div>` : '';
  return `
    <section class="reklam-panel">
      <div class="rk-head">
        <div>
          <div class="rk-title">📢 Reklam & Sponsorluk Masası</div>
          <div class="rk-sub">Talebin sponsorluk ekibine özel olarak iletildi. Paketini, ödeme tercihini ve süreci buradan takip edebilirsin.</div>
        </div>
        <a class="btn-pill" href="/reklam/ekoyildiz-ortaklik" target="_blank" rel="noopener">Paketler & Fiyatlar ↗</a>
      </div>
      <div class="rk-grid">
        <div class="rk-details">
          ${row('Paket', d.pkg) || '<div class="rk-row"><span>Paket</span><strong>Sohbette belirlenecek</strong></div>'}
          ${row('Ödeme tercihi', d.pay)}
          ${row('Topluluk / Proje', d.community)}
          ${row('Bağlantı', d.link)}
          ${row('Bütçe', d.budget)}
        </div>
        <ol class="rk-steps">
          ${steps.map(st => `<li class="${st.done ? 'done' : ''} ${st.active ? 'active' : ''}"><span class="rk-dot"></span>${st.t}</li>`).join('')}
        </ol>
      </div>
    </section>`;
}

function renderTicketChatPage(user, ticket) {
  const isClosed = ticket.status === 'closed';
  const staffJoined = !!ticket.staffJoined;
  const isOwner = !!user && user.discordId === ticket.userId;
  const isReklam = /reklam/i.test(String(ticket.category || ''));
  let mode = ticket.deliveryMode;
  if (!MODE_INFO[mode]) mode = ticket.source === 'web' && !ticket.guildKey ? 'server' : (ticket.source === 'web' ? 'web' : 'server');
  const chips = QUICK_CHIPS[isReklam ? 'reklam' : ticket.category] || QUICK_CHIPS.default;

  return `<!doctype html>
<html lang="tr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#000000">
  <title>Bilet #${esc(ticket.ticketId)} — EkoYıldız Canlı Destek</title>
  <style>
    :root {
      --bg: #000000;
      --surface: #161617;
      --elevated: #1d1d1f;
      --border: rgba(255, 255, 255, 0.1);
      --text: #f5f5f7;
      --sub: #a1a1a6;
      --muted: #86868b;
      --blue: #0071e3;
      --link: #2997ff;
      --green: #30d158;
      --orange: #ff9f0a;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: radial-gradient(ellipse 80% 45% at 50% -10%, rgba(0, 113, 227, 0.14), transparent 65%), var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Helvetica Neue", Arial, sans-serif;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      -webkit-font-smoothing: antialiased;
    }
    a { color: inherit; text-decoration: none; }
    .topbar {
      position: sticky;
      top: 0;
      z-index: 50;
      background: rgba(0, 0, 0, 0.78);
      backdrop-filter: saturate(180%) blur(20px);
      -webkit-backdrop-filter: saturate(180%) blur(20px);
      border-bottom: 1px solid var(--border);
    }
    .topbar-inner {
      max-width: 960px;
      margin: 0 auto;
      padding: 0 20px;
      height: 62px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .btn-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 8px 16px;
      border-radius: 980px;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.14);
      color: var(--text);
      font-size: 0.86rem;
      font-weight: 600;
      cursor: pointer;
      transition: background 160ms ease;
    }
    .btn-pill:hover { background: rgba(255, 255, 255, 0.15); }
    .btn-pill.primary { background: var(--blue); border-color: transparent; }
    .btn-pill.primary:hover { background: #0077ed; }

    .chat-shell {
      max-width: 960px;
      width: 100%;
      margin: 22px auto 28px;
      padding: 0 20px;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .ticket-meta-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 24px;
      padding: 18px 22px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 14px;
    }
    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 5px 12px;
      border-radius: 980px;
      font-size: 0.78rem;
      font-weight: 600;
      background: rgba(255, 159, 10, 0.14);
      color: var(--orange);
      border: 1px solid rgba(255, 159, 10, 0.3);
    }
    .status-pill.joined {
      background: rgba(48, 209, 88, 0.14);
      color: var(--green);
      border-color: rgba(48, 209, 88, 0.3);
    }
    .status-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }

    .chat-box {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 28px;
      display: flex;
      flex-direction: column;
      height: 62vh;
      min-height: 440px;
      overflow: hidden;
    }
    .chat-messages {
      flex: 1;
      overflow-y: auto;
      padding: 22px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .msg-row {
      display: flex;
      flex-direction: column;
      max-width: 78%;
    }
    .msg-row.user { align-self: flex-end; align-items: flex-end; }
    .msg-row.staff, .msg-row.ekoai { align-self: flex-start; align-items: flex-start; }
    .msg-sender {
      font-size: 0.74rem;
      color: var(--muted);
      margin-bottom: 4px;
      padding: 0 6px;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .sender-tag {
      padding: 1px 7px;
      border-radius: 980px;
      font-size: 0.68rem;
      font-weight: 700;
      background: rgba(41, 151, 255, 0.18);
      color: var(--link);
    }
    .sender-tag.real {
      background: rgba(48, 209, 88, 0.18);
      color: var(--green);
    }
    .msg-bubble {
      padding: 12px 16px;
      border-radius: 20px;
      font-size: 0.94rem;
      line-height: 1.5;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .msg-row.user .msg-bubble {
      background: var(--blue);
      color: #ffffff;
      border-bottom-right-radius: 6px;
    }
    .msg-row.staff .msg-bubble, .msg-row.ekoai .msg-bubble {
      background: var(--elevated);
      color: var(--text);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-bottom-left-radius: 6px;
    }
    .msg-time {
      font-size: 0.7rem;
      color: var(--muted);
      margin-top: 4px;
      padding: 0 6px;
    }

    .quick-chips {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      padding: 10px 18px 0;
      border-top: 1px solid rgba(255, 255, 255, 0.06);
    }
    .chip-btn {
      padding: 6px 12px;
      border-radius: 980px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(255, 255, 255, 0.05);
      color: var(--sub);
      font-size: 0.78rem;
      cursor: pointer;
      transition: all 150ms ease;
    }
    .chip-btn:hover { color: #fff; border-color: var(--link); background: rgba(41, 151, 255, 0.12); }

    .chat-input-bar {
      display: flex;
      gap: 10px;
      padding: 14px 18px;
      background: rgba(0, 0, 0, 0.28);
      align-items: center;
    }
    .chat-input {
      flex: 1;
      background: var(--elevated);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 980px;
      padding: 11px 18px;
      color: var(--text);
      font-size: 0.94rem;
      font-family: inherit;
      outline: none;
    }
    .chat-input:focus { border-color: var(--link); }
    .send-btn {
      padding: 11px 22px;
      border-radius: 980px;
      border: none;
      background: var(--blue);
      color: #fff;
      font-weight: 600;
      font-size: 0.9rem;
      cursor: pointer;
    }
    .send-btn:disabled { opacity: 0.5; cursor: not-allowed; }

    .msg-row.system { align-self: center; max-width: 90%; align-items: center; }
    .msg-row.system .msg-bubble {
      background: transparent; border: 1px dashed rgba(255,255,255,0.16); color: var(--sub);
      font-size: 0.8rem; padding: 6px 14px; border-radius: 980px;
    }

    .mode-card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 20px;
      padding: 14px 18px; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
    }
    .mode-card .mode-label { font-weight: 700; font-size: 0.92rem; }
    .mode-card .mode-desc { font-size: 0.8rem; color: var(--sub); margin-top: 2px; }
    .mode-actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .mode-actions .btn-pill { font-size: 0.8rem; padding: 7px 13px; }
    .mode-actions .btn-pill.warn { color: var(--sub); }
    .mode-actions [hidden] { display: none !important; }
    .mode-msg { font-size: 0.8rem; color: var(--green); width: 100%; display: none; }
    .mode-msg.err { color: #ff6961; }

    .reklam-panel {
      background: linear-gradient(135deg, rgba(255,159,10,0.10), rgba(0,113,227,0.06)), var(--surface);
      border: 1px solid rgba(255,159,10,0.28); border-radius: 24px; padding: 18px 22px;
    }
    .rk-head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; flex-wrap: wrap; margin-bottom: 14px; }
    .rk-title { font-weight: 800; font-size: 1.02rem; }
    .rk-sub { color: var(--sub); font-size: 0.82rem; margin-top: 3px; max-width: 560px; }
    .rk-grid { display: grid; grid-template-columns: 1.4fr 1fr; gap: 18px; }
    @media (max-width: 680px) { .rk-grid { grid-template-columns: 1fr; } }
    .rk-row { display: flex; justify-content: space-between; gap: 12px; padding: 7px 0; border-bottom: 1px solid rgba(255,255,255,0.06); font-size: 0.85rem; }
    .rk-row span { color: var(--muted); }
    .rk-row strong { text-align: right; word-break: break-word; }
    .rk-steps { list-style: none; display: flex; flex-direction: column; gap: 9px; font-size: 0.85rem; color: var(--muted); }
    .rk-steps li { display: flex; align-items: center; gap: 9px; }
    .rk-dot { width: 10px; height: 10px; border-radius: 50%; border: 2px solid rgba(255,255,255,0.25); flex: none; }
    .rk-steps li.done { color: var(--text); }
    .rk-steps li.done .rk-dot { background: var(--green); border-color: var(--green); }
    .rk-steps li.active { color: var(--orange); font-weight: 600; }
    .rk-steps li.active .rk-dot { border-color: var(--orange); box-shadow: 0 0 0 4px rgba(255,159,10,0.18); }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <a class="btn-pill" href="/tickets">← Biletlerime Dön</a>
      <div style="font-weight:700;font-size:0.96rem;">Bilet #${esc(ticket.ticketId)}</div>
      <button type="button" class="btn-pill primary" id="btnCallEko" onclick="callEko()">🔔 Eko'yu Çağır</button>
    </div>
  </header>

  <main class="chat-shell">
    <section class="ticket-meta-card">
      <div>
        <div style="font-size:1.12rem;font-weight:700;margin-bottom:4px;">${esc(ticket.subject || 'Destek Talebi')}</div>
        <div style="font-size:0.84rem;color:var(--sub);">
          Kategori: <strong>${esc(ticket.category || 'Genel')}</strong>
          • <span style="color:var(--green);" id="modeInline">${MODE_INFO[mode].label}</span>
        </div>
      </div>
      <div class="status-pill ${staffJoined ? 'joined' : ''}" id="staffStatusPill">
        <span class="status-dot"></span>
        <span id="staffStatusText">${staffJoined ? 'Eko / Yetkili Bilette' : 'Eko Bekleniyor • Yetkili Temsilci Aktif'}</span>
      </div>
    </section>

    ${isReklam ? renderReklamPanel(ticket) : ''}

    ${isOwner && !isClosed ? `
    <section class="mode-card">
      <div>
        <div class="mode-label" id="modeLabel">${MODE_INFO[mode].label}</div>
        <div class="mode-desc" id="modeDesc">${MODE_INFO[mode].desc}</div>
      </div>
      <div class="mode-actions">
        <button type="button" class="btn-pill" data-mode="web" onclick="switchMode('web')" ${mode === 'web' ? 'hidden' : ''}>🌐 Web'e Dön</button>
        <button type="button" class="btn-pill" data-mode="dm" onclick="switchMode('dm')" ${mode === 'dm' ? 'hidden' : ''}>💬 DM Ticket'a Dönüştür</button>
        <button type="button" class="btn-pill warn" data-mode="server" onclick="switchMode('server')" ${mode === 'server' ? 'hidden' : ''}>🖥️ Sunucu Ticket (önerilmez)</button>
      </div>
      <div class="mode-msg" id="modeMsg"></div>
    </section>` : ''}

    <section class="chat-box">
      <div class="chat-messages" id="chatMessages">
        <div style="text-align:center;color:var(--muted);padding:32px 0;">Mesajlar yükleniyor...</div>
      </div>

      ${isClosed ? `<div style="padding:16px;text-align:center;color:var(--muted);border-top:1px solid var(--border);">Bu bilet kapatılmıştır.</div>` : `
      <div class="quick-chips">
        ${chips.map(c => `<button type="button" class="chip-btn" data-text="${esc(c)}" onclick="sendQuick(this.dataset.text)">${esc(c)}</button>`).join('')}
      </div>
      <form class="chat-input-bar" onsubmit="handleSend(event)">
        <input type="text" id="msgInput" class="chat-input" placeholder="Mesajınızı yazın..." autocomplete="off" maxlength="1500">
        <button type="submit" id="sendBtn" class="send-btn">Gönder</button>
      </form>
      `}
    </section>
  </main>

  <script>
    const TICKET_ID = ${JSON.stringify(ticket.ticketId)};
    let isSending = false;

    function escHtml(s) {
      return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    }

    function renderMessages(messages, staffJoined) {
      const box = document.getElementById('chatMessages');
      const pill = document.getElementById('staffStatusPill');
      const statusTxt = document.getElementById('staffStatusText');
      if (pill && statusTxt) {
        pill.classList.toggle('joined', !!staffJoined);
        statusTxt.textContent = staffJoined ? 'Eko / Yetkili Bilette' : 'Eko Bekleniyor • Yetkili Temsilci Aktif';
      }

      if (!messages || !messages.length) {
        box.innerHTML = '<div style="text-align:center;color:var(--muted);padding:32px 0;">Henüz mesaj yok. Aşağıdan yazabilirsiniz.</div>';
        return;
      }

      const wasAtBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) < 80;
      box.innerHTML = messages.map((m) => {
        const cls = m.sender === 'user' ? 'user' : (m.sender === 'staff' ? 'staff' : (m.sender === 'system' ? 'system' : 'ekoai'));
        if (cls === 'system') {
          return '<div class="msg-row system"><div class="msg-bubble">' + escHtml(m.content) + '</div></div>';
        }
        const badge = m.sender === 'staff'
          ? '<span class="sender-tag real">Eko / Yetkili</span>'
          : (m.sender === 'ekoai' ? '<span class="sender-tag">Yetkili Masası</span>' : '');
        const time = m.createdAt ? new Date(m.createdAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) : '';
        return '<div class="msg-row ' + cls + '">'
          + '<div class="msg-sender"><span>' + escHtml(m.senderName || (cls === 'user' ? 'Siz' : 'Yetkili')) + '</span>' + badge + '</div>'
          + '<div class="msg-bubble">' + escHtml(m.content) + '</div>'
          + (time ? '<div class="msg-time">' + time + '</div>' : '')
          + '</div>';
      }).join('');

      if (wasAtBottom) box.scrollTop = box.scrollHeight;
    }

    async function loadMessages() {
      try {
        // Sekme görünürken yapılan yoklama "sitede" sayılır; o sırada DM bildirimi gönderilmez
        const visible = document.visibilityState === 'visible' ? '1' : '0';
        const res = await fetch('/api/tickets/' + encodeURIComponent(TICKET_ID) + '/messages?visible=' + visible, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (data.success) {
          renderMessages(data.messages, data.staffJoined);
          if (data.deliveryMode) applyMode(data.deliveryMode);
        }
      } catch (_) {}
    }

    async function sendText(text) {
      if (!text || isSending) return;
      isSending = true;
      const btn = document.getElementById('sendBtn');
      const input = document.getElementById('msgInput');
      if (btn) { btn.disabled = true; btn.textContent = 'Yazıyor...'; }
      try {
        const res = await fetch('/api/tickets/' + encodeURIComponent(TICKET_ID) + '/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: text })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          if (input) input.value = '';
          renderMessages(data.messages, data.staffJoined);
          const box = document.getElementById('chatMessages');
          box.scrollTop = box.scrollHeight;
        }
      } finally {
        isSending = false;
        if (btn) { btn.disabled = false; btn.textContent = 'Gönder'; }
      }
    }

    function handleSend(e) {
      e.preventDefault();
      const input = document.getElementById('msgInput');
      const val = input ? input.value.trim() : '';
      if (val) sendText(val);
    }

    function sendQuick(text) {
      sendText(text);
    }

    async function callEko() {
      const btn = document.getElementById('btnCallEko');
      if (btn) { btn.disabled = true; btn.textContent = 'Bildiriliyor...'; }
      try {
        const res = await fetch('/api/tickets/' + encodeURIComponent(TICKET_ID) + '/call-eko', { method: 'POST' });
        if (res.ok) {
          if (btn) btn.textContent = '✓ Eko Çağrıldı';
          loadMessages();
        } else if (btn) {
          btn.disabled = false; btn.textContent = '🔔 Eko\\'yu Çağır';
        }
      } catch (_) {
        if (btn) { btn.disabled = false; btn.textContent = '🔔 Eko\\'yu Çağır'; }
      }
    }

    const MODE_INFO = ${JSON.stringify(MODE_INFO)};
    let currentMode = ${JSON.stringify(mode)};

    function applyMode(mode) {
      if (!MODE_INFO[mode] || mode === currentMode) return;
      currentMode = mode;
      const l = document.getElementById('modeLabel');
      const d = document.getElementById('modeDesc');
      const inl = document.getElementById('modeInline');
      if (l) l.textContent = MODE_INFO[mode].label;
      if (d) d.textContent = MODE_INFO[mode].desc;
      if (inl) inl.textContent = MODE_INFO[mode].label;
      document.querySelectorAll('.mode-actions [data-mode]').forEach(b => { b.hidden = b.dataset.mode === mode; });
    }

    async function switchMode(mode) {
      if (mode === 'server' && !confirm('Sunucu ticket\\'ı önerilmez: Discord kanalına erişim açılır ve yazışmalar bildirimler arasında kaybolabilir. Devam edilsin mi?')) return;
      const msg = document.getElementById('modeMsg');
      const buttons = document.querySelectorAll('.mode-actions button');
      buttons.forEach(b => b.disabled = true);
      try {
        const res = await fetch('/api/tickets/' + encodeURIComponent(TICKET_ID) + '/mode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode })
        });
        const data = await res.json().catch(() => ({}));
        if (msg) {
          msg.style.display = 'block';
          msg.classList.toggle('err', !res.ok);
          msg.textContent = res.ok ? (data.message || 'Mod değiştirildi.') : (data.error || 'Mod değiştirilemedi, lütfen tekrar deneyin.');
          if (res.ok && data.channelUrl) {
            msg.innerHTML = '';
            const a = document.createElement('a');
            a.href = data.channelUrl; a.target = '_blank'; a.rel = 'noopener';
            a.textContent = '🖥️ Discord kanalını aç ↗';
            a.style.textDecoration = 'underline';
            msg.appendChild(a);
          }
        }
        if (res.ok && data.deliveryMode) applyMode(data.deliveryMode);
        loadMessages();
      } catch (_) {
        if (msg) { msg.style.display = 'block'; msg.classList.add('err'); msg.textContent = 'Bağlantı hatası, lütfen tekrar deneyin.'; }
      } finally {
        buttons.forEach(b => b.disabled = false);
      }
    }

    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadMessages(); });
    loadMessages();
    setInterval(loadMessages, 3000);
  </script>
</body>
</html>`;
}

module.exports = { renderTicketChatPage };

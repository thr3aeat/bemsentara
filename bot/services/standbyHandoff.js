'use strict';

const net = require('net');

/**
 * Yedek sağlık ucunu, asıl uygulama AYNI portu dinlemeye başlayana kadar açık tutar.
 * Eskiden uç, uygulama yüklenmeden kapatılıyordu; açılış 30+ sn sürünce Render "bağlantı reddedildi"
 * deyip servisi yeniden başlatıyor, yedek hiçbir zaman devralamıyordu.
 */
function handOffOnListen({ standby, port, close, proto = net.Server.prototype }) {
  if (!standby || !standby.listening) return;
  const original = proto.listen;
  proto.listen = function listen(...args) {
    const requested = args[0] && typeof args[0] === 'object' ? args[0].port : args[0];
    if (this === standby || Number(requested) !== Number(port)) return original.apply(this, args);
    proto.listen = original;
    Promise.resolve(close()).then(() => original.apply(this, args)).catch((err) => this.emit('error', err));
    return this;
  };
}

module.exports = { handOffOnListen };

'use strict';

/** reply/update/deferReply/followUp: etkileşim önceden onaylandıysa hata vermek yerine yanıtı iletir. */
function install(discord = require("discord.js")) {
    const { CommandInteraction, MessageComponentInteraction, ModalSubmitInteraction, MessageFlags, MessageFlagsBitField } = discord;
    const EphemeralFlag = MessageFlags?.Ephemeral ?? 64;

    const patchInteractionOptions = (options) => {
      if (options && typeof options === "object") {
        if (options.ephemeral !== undefined) {
          if (options.ephemeral) {
            options.flags = (options.flags || 0) | EphemeralFlag;
          }
          delete options.ephemeral;
        }
      }
      return options;
    };

    // disableEveryone alt sınıflara (ButtonInteraction vb.) kendi reply'ını yazar; yalnızca üst sınıfı yamamak
    // butonlarda hiç çalışmıyordu. Alt sınıflarda yalnızca KENDİ metodu olanlar yamalanır.
    const base = [CommandInteraction, MessageComponentInteraction, ModalSubmitInteraction];
    const leaves = Object.values(discord).filter((C) => typeof C === "function" && !base.includes(C) && base.some((B) => B && C.prototype instanceof B));
    for (const cls of [...base, ...leaves]) {
      if (cls && cls.prototype) {
        const own = (name) => (base.includes(cls) || Object.prototype.hasOwnProperty.call(cls.prototype, name) ? cls.prototype[name] : null);
        const origReply = own("reply");
        if (origReply) {
          cls.prototype.reply = function (options) {
            if (typeof options === "string") {
              options = { content: options };
            }
            patchInteractionOptions(options);
            // Emniyet ağı (otomatik erteleme) önce davrandıysa reply hata verir; yanıtı yine de ilet
            if (this.replied) return this.followUp(options);
            // deferUpdate ile onaylandıysa editReply asıl paneli silerdi; ayrı gizli mesaj gönder
            if (this.deferred && this.isMessageComponent?.() && this.ephemeral === null) {
              return this.followUp({ ...options, flags: new MessageFlagsBitField(options?.flags ?? 0).add(EphemeralFlag).bitfield });
            }
            if (this.deferred) {
              const { flags, ...rest } = options || {};
              // Components V2 bayrağı düzenlemede de gerekli; diğerleri (gizli vb.) editReply'da geçersiz
              if (new MessageFlagsBitField(flags ?? 0).has(MessageFlags.IsComponentsV2)) rest.flags = MessageFlags.IsComponentsV2;
              return this.editReply(rest);
            }
            return origReply.call(this, options);
          };
          const origUpdate = own("update");
          if (origUpdate) {
            cls.prototype.update = function (options) {
              if (this.deferred || this.replied) {
                if (typeof options === "string") options = { content: options };
                const { flags, ...rest } = options || {};
                return this.editReply(rest);
              }
              return origUpdate.call(this, options);
            };
          }
        }

        const origDeferReply = own("deferReply");
        if (origDeferReply) {
          cls.prototype.deferReply = function (options) {
            if (this.deferred || this.replied) {
              return Promise.resolve(null);
            }
            patchInteractionOptions(options);
            // Otomatik erteleme (1.8 sn emniyet ağı) o an gönderiliyorsa önce onu bekle;
            // aynı anda iki onay gitmesi "Interaction has already been acknowledged" hatası verir.
            if (this._deferPromise && !this._deferSettled) {
              return this._deferPromise.then(() => (this.deferred || this.replied ? null : origDeferReply.call(this, options)));
            }
            this._ackInFlight = true;
            const p = origDeferReply.call(this, options);
            p.finally(() => { this._ackInFlight = false; }).catch(() => {});
            return p;
          };
        }

        const origFollowUp = own("followUp");
        if (origFollowUp) {
          cls.prototype.followUp = function (options) {
            if (typeof options === "string") {
              options = { content: options };
            }
            patchInteractionOptions(options);
            return origFollowUp.call(this, options);
          };
        }
      }
    }
}

module.exports = { install };

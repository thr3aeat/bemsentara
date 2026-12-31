const { ChannelType, PermissionFlagsBits } = require("discord.js");
const { handleButtonInteraction } = require("./buttonHandler");
const { handleSelectInteraction } = require("./selectHandler");
const { handleModalSubmit } = require("./modalHandler");
const { handleGeneralCommand } = require("./generalCommandHandler");
const { handleEconomyCommand } = require("./economyCommandHandler");
const { handleFunCommand } = require("./funCommandHandler");
const { handleModerationCommand } = require("./moderationCommandHandler");
const { setupCentralAuditHandler } = require("./centralAuditHandler");

// Preload services/handlers to speed up interaction responses and prevent timeouts
const { handleSurveyButton } = require('../services/surveyAI');
const { handleInterviewButton } = require('../services/modInterview');
const { handleCoachButton } = require('../services/staffCoach');
const { handleDMCloseButton, handleDMButton, handleDMModal } = require('../services/dmTicket');
const { handleBanButton, handleWarnButton, handleAdLinkButton, handleAdLinkModal } = require('../services/ticketAI');
const { handleDiscordAbuseButton } = require("./discordAbuseButtonHandler");
const { handleNightUnbanButton } = require("../services/discordAbuseDetector");
const { handleAbuseButton, handleRobloxInteractions } = require("./robloxInteractionHandler");
const {
  handleAppealButton,
  handleAppealDecisionButton,
  handleAppealModalSubmit,
  handleAppealModalExtras,
  handleAppealDmBridge,
  handleAppealChannelBridge,
} = require('../services/banAppeal');
const { handleModActionApproval } = require("../services/modActionService");
const { handleStartTrigger, handleAnswerInteraction, handleDelayExam1h } = require('../services/aiExamService');
const { handleVoiceButton, handleVoiceSelect, handleVoiceModal } = require("./voiceButtonHandler");
const StaffProgress = require("../../models/StaffProgress");
const logger = require("../../utils/logger");

const nightChatTracker = new Map();
const dailyChatTracker = new Map();
const photoTracker = new Map();
const botFriendTracker = new Map();

function initializeDiscordHandlers(client) {
  // Intercept and patch interaction replies to avoid ephemeral deprecation warnings
  try {
    const { CommandInteraction, MessageComponentInteraction, ModalSubmitInteraction, MessageFlags, MessageFlagsBitField, ChannelType } = require("discord.js");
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

    const classesToPatch = [CommandInteraction, MessageComponentInteraction, ModalSubmitInteraction];
    for (const cls of classesToPatch) {
      if (cls && cls.prototype) {
        const origReply = cls.prototype.reply;
        if (origReply) {
          cls.prototype.reply = function (options) {
            if (typeof options === "string") {
              options = { content: options };
            }
            patchInteractionOptions(options);
            // Emniyet ağı (otomatik erteleme) önce davrandıysa reply hata verir; yanıtı yine de ilet
            if (this.replied) return this.followUp(options);
            if (this.deferred) {
              const { flags, ...rest } = options || {};
              // Components V2 bayrağı düzenlemede de gerekli; diğerleri (gizli vb.) editReply'da geçersiz
              if (new MessageFlagsBitField(flags ?? 0).has(MessageFlags.IsComponentsV2)) rest.flags = MessageFlags.IsComponentsV2;
              return this.editReply(rest);
            }
            return origReply.call(this, options);
          };
          const origUpdate = cls.prototype.update;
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

        const origDeferReply = cls.prototype.deferReply;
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

        const origFollowUp = cls.prototype.followUp;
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
  } catch (err) {
    console.error("[deprecationPatch] Failed to apply interaction reply patches:", err.message);
  }

  const { initializeVoiceAndBanHandlers } = require("./voiceHandler");
  initializeVoiceAndBanHandlers(client);

  // Yeni Hesap Güvenlik Sistemi
  const { initializeNewAccountHandler } = require("./newAccountHandler");
  const { initializeNewAccountMessageHandler } = require("./newAccountMessageHandler");
  initializeNewAccountHandler(client);
  initializeNewAccountMessageHandler(client);

  // Merkezi Denetim Günlüğü Handler'ını başlat
  setupCentralAuditHandler(client);

  // Çoklu Sunucu Forum Log Sistemini başlat (Category: 1533849612945719296)
  const { setupForumLogHandlers } = require("./forumLogHandler");
  setupForumLogHandlers(client);

  // Çift Yönlü Güven ve Performans Puanı Sistemi
  const { initializeTrustScoreHandlers } = require("./trustScoreHandler");
  initializeTrustScoreHandlers(client);

  // Eko Yıldız forum/reklam gönderileri: kural denetimi, DM teşekkür, öne çıkarma ve çark
  const { initEkoForumAdService } = require("../services/ekoForumAdService");
  initEkoForumAdService(client);
  // Yeni Kategori Oluşturulduğunda Otomatik Büyük Harf + Arrow Biçimlendirme
  client.on("channelCreate", async (channel) => {
    try {
      if (!channel || channel.type !== ChannelType.GuildCategory) return;
      if (channel.guild?.id !== '1367646464804655104') return;
      const name = channel.name;
      if (!name) return;

      const match = name.match(/^([\p{Extended_Pictographic}\p{Emoji_Presentation}\ufe0f\u200d]+)(.*)$/u);
      let newName;
      if (match) {
        const emoji = match[1];
        const rest = match[2];
        const cleanRest = rest.replace(/^[\s\-_→\->]+/, '').trim();
        const upperRest = cleanRest.toLocaleUpperCase('tr-TR');
        newName = upperRest ? `${emoji} → ${upperRest}` : name.toLocaleUpperCase('tr-TR');
      } else {
        newName = name.toLocaleUpperCase('tr-TR');
      }

      if (newName && newName !== name) {
        console.log(`[categoryAutoFormat] 🔄 New category auto-formatted: "${name}" -> "${newName}"`);
        await channel.setName(newName).catch((err) => {
          console.error(`[categoryAutoFormat] Failed to rename category "${name}":`, err.message);
        });
      }
    } catch (err) {
      console.error("[categoryAutoFormat] Error handling channelCreate:", err.message);
    }
  });

  client.once("ready", async () => {
    logger.section("READY INITIALIZATION");
    logger.info("Bot hazır, servisler başlatılıyor...");

    const { ensureVerifyHelpMessage } = require("../services/verifyHelpMessage");
    const { ensureVoicePanelMessage } = require("../services/voicePanelMessage");
    const { ensureTMTVerifyHelpMessage } = require("../services/tmtVerifyHelpMessage");
    const { ensureTMTSupportMessage } = require("../services/tmtSupportMessage");
    const { ensureEkoSupportMessage } = require("../services/ekoSupportMessage");
    const { ensureTMTRules } = require("../services/ensureTMTRules");
    const { startCleanupScheduler } = require("../services/ticketCleanup");
    const { startStaffScheduler, notifyAllStaffAboutV7 } = require("../services/staffSystem");
    const { RULE_PREFIX } = require("../services/tmtAutomodService");
    const { startAtaturkHistoryScheduler } = require("../services/ataturkHistoryAI");
    const { startEkoYildizHistoryScheduler } = require("../services/ekoYildizHistoryAI");
    const { startYouTubeMilestoneScheduler } = require("../services/youtubeMilestoneService");
    const { initializeRoblox, ensureRobloxManagementMenu, ensureEkoYildizRobloxMenu, ensureAlliedRobloxMenu, ensureBemRobloxMenu } = require("../services/robloxGroupManager");
    const { startAuditLogPoller } = require("../services/robloxAuditLogPoller");
    const { initTMTInvites, ensureTMTLogEmbed } = require("../services/tmtLogger");
    const { ensureAlliedVerifyHelpMessage, ensureAlliedSupportMessage } = require("../services/alliedRoleSyncService");
    const { ensureAdminPanels } = require("../services/panelManager");
    const { startJailScheduler } = require("../services/jailService");
    const { startScheduler: startFormInterviewScheduler } = require("../services/formInterviewScheduler");

    startJailScheduler(client);
    try {
      startFormInterviewScheduler();
    } catch (schedErr) {
      console.error("[formInterviewScheduler] Start error:", schedErr.message);
    }

    // Tüm Kategorilerin Büyük Harfe Dönüştürülmesi (Startup - İsteğe Bağlı)
    if (process.env.SYNC_CHANNEL_AESTHETICS === "true") {
      try {
        const { formatGuildChannelNames } = require('../services/channelAestheticsService');
        setTimeout(() => formatGuildChannelNames(client).catch(err => {
          console.error('[channelAesthetics] Başlatma Hatası:', err.message);
        }), 8000);
      } catch (err) {
        console.error('[channelAesthetics] Yükleme Hatası:', err.message);
      }
    }

    // Start Voice Scan Scheduler for Trust Score System
    try {
      const { scanVoiceChannels, startTrustScoreDecayScheduler } = require("../services/security/trustScoreService");
      // Run once on startup after a delay
      setTimeout(() => scanVoiceChannels(client).catch(() => { }), 15000);
      // Run every 30 minutes
      setInterval(() => {
        scanVoiceChannels(client).catch(err => console.error("[scanVoiceChannels Interval] Error:", err.message));
      }, 30 * 60 * 1000);
      console.log("✅ Güven Puanı Ses Kanalı Tarayıcısı başlatıldı.");

      startTrustScoreDecayScheduler(client);
    } catch (trustErr) {
      console.error("[TrustScore] Ses tarayıcı/decay başlatılamadı:", trustErr.message);
    }

    // TMT → TFD tek seferlik tam sunucu klonlama + kurallar/honeypot/panel kurulumu
    // Önce sunucu klonlanır ve yeni rol/kanal ID'leri eşlenir, ardından normal TMT servisleri çalışır.
    try {
      const { runTmtToTfdMigration } = require("../services/tmtToTfdMigrationService");
      runTmtToTfdMigration(client)
        .then((migRes) => {
          // Eğer bu açılışta paneller zaten tek seferlik gönderildiyse tekrar tetikleme
          if (migRes && migRes.ok && migRes.panelResults) return;
          ensureTMTSupportMessage(client).catch(err => console.error("[TMTSupport] panel:", err.message));
          require("../services/tmtTransferService").ensureTransferPanel(client).catch(err => console.error("[TMTTransfer] panel:", err.message));
          ensureTMTRules(client).catch(err => console.error("[TMT Rules] ensure:", err.message));
        })
        .catch(err => {
          console.error("[TMT→TFD Migration] Başlatma hatası:", err.message);
          ensureTMTSupportMessage(client).catch(e => console.error("[TMTSupport] panel:", e.message));
          require("../services/tmtTransferService").ensureTransferPanel(client).catch(e => console.error("[TMTTransfer] panel:", e.message));
          ensureTMTRules(client).catch(e => console.error("[TMT Rules] ensure:", e.message));
        });
    } catch (migLoadErr) {
      console.error("[TMT→TFD Migration] Modül yüklenemedi:", migLoadErr.message);
      ensureTMTSupportMessage(client).catch(err => console.error("[TMTSupport] panel:", err.message));
      require("../services/tmtTransferService").ensureTransferPanel(client).catch(err => console.error("[TMTTransfer] panel:", err.message));
      ensureTMTRules(client).catch(err => console.error("[TMT Rules] ensure:", err.message));
    }
    // TMT Branş & Departman Sunucu Rehberi (Components V2 → 1579259701181284383),
    // Transfer paneli (1579259683057832093) ve tüm TMT alt sunucularında doğrulama-yardım panelleri
    setTimeout(() => {
      require("../services/tmtServerGuideService").ensureTmtServerGuide(client)
        .catch(err => console.error("[TMT ServerGuide] hata:", err.message));
      require("../services/tmtTransferService").ensureTransferPanel(client)
        .catch(err => console.error("[TMTTransfer] panel:", err.message));
      require("../services/robloxGroupManager").ensureRobloxManagementMenu(client)
        .catch(err => console.error("[TMT RobloxMenu] panel:", err.message));
      require("../services/tmtTransferFlowService").startTransferWatch(client);
      // Deploy/yeniden başlatma sırasında yarım kalan ticket kapatmalarını tamamla (açılışta ve 10 dk'da bir)
      const runRecover = () => require("./modalHandler").recoverUnfinishedCloses(client).catch((e) => console.warn("[closeTicket] Kurtarma:", e?.message || e));
      runRecover();
      setInterval(runRecover, 10 * 60 * 1000).unref?.();
      require("../services/tmtSubServerSyncService").ensureTmtSubServerVerifyPanels(client)
        .catch(err => console.error("[TMT SubVerify] hata:", err.message));
      // TMT sistemi: süreli ban taraması, ban affı paneli, eksik sunucu raporu
      try { require("../services/tmtSystem").init(client); } catch (err) { console.error("[TMT] init:", err.message); }
    }, 12000);

    // Süresi dolan davetler rehberde ölü link olarak kalmasın
    setInterval(() => {
      require("../services/tmtServerGuideService").ensureTmtServerGuide(client)
        .catch(err => console.error("[TMT ServerGuide] hata:", err.message));
    }, 12 * 60 * 60 * 1000).unref();

    // Yeni bir TMT alt sunucusuna katıldığında doğrulama-yardım panelini otomatik kur
    client.on("guildCreate", (guild) => {
      try {
        const { getTmtSubServer } = require("../config/tmtSubServers");
        const sub = getTmtSubServer(guild.id);
        if (sub) {
          require("../services/tmtSubServerSyncService")
            .ensureVerifyPanelForSubServer(client, sub)
            .catch(err => console.warn("[TMT SubVerify] guildCreate hatası:", err.message));
          // Bot artık bu sunucuda kalıcı davet oluşturabilir; rehberdeki linki yenile
          require("../services/tmtServerGuideService").ensureTmtServerGuide(client)
            .catch(err => console.warn("[TMT ServerGuide] guildCreate hatası:", err.message));
        }
      } catch (_) {}
    });

    // Paneli gelmemiş açık ticketlere sade panel gönder (paneli olanlara dokunmaz)
    setTimeout(() => {
      require("../services/ticketLifecycleService").retryMissingTicketPanels(client)
        .catch(err => console.error("[Ticket] panel tamamlama:", err.message));
    }, 40000);

    // Eski TMT sunucusundakilere tek seferlik göç DM'i (bittiyse hiçbir şey yapmaz; yarıda kaldıysa devam eder)
    setTimeout(() => {
      require("../services/tmtMigrationDmService").autoStartMigrationDm(client)
        .catch(err => console.error("[TMTGoc] otomatik başlatma:", err.message));
    }, 60000);

    // TMT ticket arşivi: kanalı duran ve henüz arşivlenmemiş ticketleri bir kez arşive al
    setTimeout(() => {
      require("../services/tmtTicketArchive").backfill(client)
        .catch(err => console.error("[TMT Arşiv] açılış taraması:", err.message));
    }, 120000);

    // TMT açık ticketlerini tek kategoride topla (zaten oradakilere dokunmaz)
    setTimeout(() => {
      require("../services/tmtTicketConfig").moveOpenTmtTicketsToParent(client)
        .catch(err => console.error("[TMT Ticket] taşıma:", err.message));
    }, 25000);

    // Mevcut eski ticket-tk-... / dm-tk-... kanallarını kullanıcı adına çevir (idempotent)
    setTimeout(() => {
      require("../services/ticketChannelNamingService").renameLegacyTicketChannels(client)
        .catch(err => console.error("[TicketNaming] eski kanal göçü:", err.message));
    }, 32000);

    // Eko AI başlangıç asistanı bilgi indeksini eski ticketlerden yerel ve tasarruflu hazırla (0 API çağrısı)
    setTimeout(() => {
      require("../../server/services/ticketKnowledgeTrainer").warmKnowledgeIndex()
        .catch(err => console.error("[TicketKnowledge] indeks hazırlama:", err.message));
    }, 45000);

    // TMT doğrulama yardım mesajı: her açılışta kontrol (varsa düzenler, yoksa bir kez gönderir)
    setTimeout(() => {
      require("../services/tmtVerifyHelpMessage").ensureTMTVerifyHelpMessage(client)
        .catch(err => console.error("[TMT VerifyHelp] ensure:", err.message));
    }, 20000);

    // 2027 Zaman Kapsülü bilgilendirme mesajı (yalnızca yoksa gönderir) + arşiv tamamlama
    require("../services/timeCapsuleService").initTimeCapsule(client).catch(err => console.error("[TimeCapsule]", err.message));

    // Startup panel sync (Her başlatmada gereksiz mesaj güncellemesi yapılmaması için varsayılan olarak kapalıdır)
    if (process.env.SYNC_PANELS_ON_STARTUP === "true") {
      try {
        await ensureVerifyHelpMessage(client);
        await ensureVoicePanelMessage(client);
        await ensureTMTVerifyHelpMessage(client);
        await ensureTMTSupportMessage(client);
        await ensureEkoSupportMessage(client);
        await ensureTMTRules(client);
        await ensureAdminPanels(client);
        await initializeRoblox();
        await ensureRobloxManagementMenu(client);
        await ensureEkoYildizRobloxMenu(client);
        await ensureAlliedRobloxMenu(client);
        await ensureBemRobloxMenu(client);
        await ensureAlliedVerifyHelpMessage(client);
        await ensureAlliedSupportMessage(client);
        await ensureTMTLogEmbed(client);
      } catch (syncErr) {
        console.error("[StartupSync] Panel senkronizasyon hatası:", syncErr.message);
      }
    } else {
      console.log("ℹ️ [StartupSync] Başlangıç mesaj/panel güncellemeleri devreden çıkarıldı.");
      await initializeRoblox().catch(() => {});
    }

    try {
      const { ensureUserAuditPanel } = require("../services/userAuditPanelService");
      const { ensureRecruitmentPanelMessage } = require("../services/staffRecruitmentPanelService");
      const { ensureSelfRolePanel } = require("../services/robloxLandSelfRolePanelService");
      await ensureUserAuditPanel(client);
      await ensureRecruitmentPanelMessage(client);
      await ensureSelfRolePanel(client);
    } catch (panelErr) {
      console.error("[UserAuditPanel/RecruitmentPanel/SelfRolePanel] Initial load error:", panelErr.message);
    }

    startAuditLogPoller(client);
    const { startDiscordAbuseDetector } = require("../services/discordAbuseDetector");
    startDiscordAbuseDetector(client);
    // Üst yetkililere (synx) yanlışlıkla verilen otomatik cezaları geri al
    require("../services/trustedUserPunishmentRestore").restoreTrustedUserPunishments(client)
      .catch(err => console.error("[TrustedRestore] Hata:", err.message));
    const { initRestrictedAdminGuard } = require("../services/restrictedAdminGuard");
    initRestrictedAdminGuard(client);
    await initTMTInvites(client);

    startCleanupScheduler();
    startStaffScheduler(client);
    notifyAllStaffAboutV7(client).catch(() => { });
    startAtaturkHistoryScheduler(client);
    startEkoYildizHistoryScheduler(client);
    require("../services/staleInstanceGuard").startStaleInstanceGuard(client);
    startYouTubeMilestoneScheduler(client);

    try {
      const { initModCheckScheduler } = require("../services/modCheckService");
      initModCheckScheduler(client);
    } catch (modCheckErr) {
      console.error("[ready] ModCheckScheduler başlatılamadı:", modCheckErr.message);
    }

    // Kapatılan & Arşive alınan ticket kanalları izin tarayıcısı (Tek seferlik)
    try {
      const { scanAndFixArchivedTicketPermissions } = require("../services/archiveService");
      setTimeout(() => {
        scanAndFixArchivedTicketPermissions(client).catch(err => {
          console.error("[ready] Ticket arşivi izin kontrolü hatası:", err.message);
        });
      }, 10000);
    } catch (arcErr) {
      console.error("[ready] ArchiveService yüklenemedi:", arcErr.message);
    }

    // RobloxDevs / Robloxland Tek Seferlik Paneller Kurulumu & Seviye Ses XP Takibi
    try {
      const { deployRobloxDevsSetup } = require("../services/robloxDevsSetupService");
      const { initVoiceXpTracker, initMissingLevelRoleSync } = require("../services/robloxLandLevelService");
      const { initAchievementTracker } = require("../services/robloxLandAchievementService");
      setTimeout(() => {
        deployRobloxDevsSetup(client).catch(err => {
          console.error("[ready] RobloxDevsSetup deploy error:", err.message);
        });
        initVoiceXpTracker(client);
        initMissingLevelRoleSync(client);
        initAchievementTracker(client);
      }, 8000);
    } catch (rdErr) {
      console.error("[ready] RobloxDevsSetupService / LevelService yüklenemedi:", rdErr.message);
    }

    // Aras AI soruşturma botu (DISCORDTOKENVERY token ile)
    try {
      const { initVeryBot } = require("../services/banInvestigationAI");
      initVeryBot(client).catch(err => {
        console.warn("[ready] Aras (VeryBot) başlatılamadı:", err.message);
      });
    } catch (err) {
      console.warn("[ready] banInvestigationAI yüklenemedi:", err.message);
    }

    // Haftalık ve Aylık Lider Yetkili Seçim Zamanlayıcısı
    try {
      const { startModSelectionScheduler } = require("../services/modSelectionService");
      startModSelectionScheduler(client);
    } catch (err) {
      console.error("[ready] Lider yetkili seçim zamanlayıcısı başlatılamadı:", err.message);
    }

    // Okul otomatik mezuniyet kontrolü — günde bir kez (24 saatte bir)
    try {
      const { autoGraduateOverdueStudents } = require('../services/moderatorSchool');
      // İlk çalıştırma: bot açılışından 30 saniye sonra
      setTimeout(() => autoGraduateOverdueStudents(client).catch(() => { }), 30000);
      // Sonraki çalıştırmalar: her 24 saatte bir
      setInterval(() => autoGraduateOverdueStudents(client).catch(() => { }), 24 * 60 * 60 * 1000);
    } catch (err) {
      console.error('[ready] Okul otomatik mezuniyet zamanlayıcısı başlatılamadı:', err.message);
    }

    // Soruşturma & Dava Sistemi Otomatik Buton Kurulumu ve Zamanlayıcısı
    try {
      const { setupTriggerButton, checkInactivityTimers } = require("../services/investigationService");
      const { setupCourtTriggerButton } = require("../services/courtService");
      setupTriggerButton(client).catch(() => { });
      setupCourtTriggerButton(client).catch(() => { });
      const { setupEkoYildizThanksPanel } = require("../services/ekoYildizThanksService");
      setupEkoYildizThanksPanel(client).catch(() => { });
      setInterval(() => {
        checkInactivityTimers(client).catch(() => { });
      }, 60000);
    } catch (err) {
      console.error("[ready] Soruşturma & Dava sistemi başlatma hatası:", err.message);
    }

    // RoWifi Auto Detection Scheduler
    try {
      const { startAutoDetectionScheduler } = require("../services/rowifiService");
      startAutoDetectionScheduler(client);
    } catch (err) {
      console.error("[rowifiScheduler] Scheduler baslatilamadi:", err.message);
    }

    // Birim Rol Doğrulama (Bot restart'ta bir kere çalış)
    try {
      const { verifyAllUnitRoles } = require("../services/unitStartupVerifier");
      await verifyAllUnitRoles(client);
    } catch (err) {
      console.error("[unitStartupVerifier] Rol doğrulama hatası:", err.message);
    }

    // Sosyal Medya Toplam Abone/Takipçi Sayacı Zamanlayıcısı (07:00 Günlük + Açılışta)
    try {
      const { startSocialStatsScheduler } = require("../services/socialStatsService");
      startSocialStatsScheduler(client);
    } catch (err) {
      console.error("[socialStats] Zamanlayıcı başlatma hatası:", err.message);
    }

    // Birim Aylık Terfi Döngüsü Planlayıcısı
    try {
      const { startMonthlyPromotionScheduler } = require("../services/unitMonthlyPromotionService");
      startMonthlyPromotionScheduler(client);
    } catch (err) {
      console.error("[monthlyPromotion] Planlayıcı başlatma hatası:", err.message);
    }

    // Ban Birimi Rütbe Sistemi Başlatma
    try {
      const { ensureBanBirimRoles } = require("../services/banBirimRankManager");
      const GUILD_ID = '1466927911364726845';
      const guild = await client.guilds.fetch(GUILD_ID).catch(() => null);
      if (guild) {
        // Sezon 1 rollerini oluştur
        await ensureBanBirimRoles(guild, 1);
        // Sezon 2 rollerini de oluştur (hazır olması için)
        await ensureBanBirimRoles(guild, 2);
        logger.success('[banBirimRanks] Ban Birimi rütbe sistem rolleri başlatıldı');
      }
    } catch (err) {
      console.error("[banBirimRanks] Başlatma hatası:", err.message);
    }

    // Koçlara Hoşgeldin Mesajı (Bot Başlatıldığında)
    try {
      const { sendCoachWelcomeOnStartup } = require("../services/coachWelcomeService");
      sendCoachWelcomeOnStartup(client).then(result => {
        if (result.success) {
          logger.success(`[coachWelcome] ${result.sentCount} koça hoşgeldin mesajı gönderildi`);
        }
      }).catch(err => {
        console.error("[coachWelcome] Hata:", err.message);
      });
    } catch (err) {
      console.error("[coachWelcome] Başlatma hatası:", err.message);
    }

    // EkoYıldız Teşekkürler Paneli & Otomatik Dinamik Güncelleyici
    try {
      const { setupThanksAutoUpdater } = require("../services/thanksService");
      setupThanksAutoUpdater(client);
    } catch (err) {
      console.error("[thanksAutoUpdater] Başlatma hatası:", err.message);
    }

    // Automod İtiraz & Telegram Gecikme Takip Planlayıcısı
    try {
      const { startAppealMonitoringScheduler } = require("../services/automodAppealService");
      startAppealMonitoringScheduler(client);
    } catch (err) {
      console.error("[automodAppealScheduler] Başlatma hatası:", err.message);
    }

    // Moderatör Okulu Başlatma

// Moderatör Okulu Başlatma
    try {
      const { initializeModeratorSchool } = require("../services/moderatorSchool");
      initializeModeratorSchool(client).catch(err => {
        console.error("[moderatorSchool] Başlatma hatası:", err.message);
      });
    } catch (err) {
      console.error("[moderatorSchool] Başlatma hatası:", err.message);
    }

    // Telegram AI Chat dinleyicisini başlat
    try {
      const { startTelegramPolling } = require("../services/telegramService");
      startTelegramPolling(client);
      try { require("../services/ekoAITicketService").startEkoAITicketMonitor(client); } catch (e) { console.error("[EKOai] Init error:", e.message); }
    } catch (err) {
      console.error("[Telegram] Başlatılamadı:", err.message);
    }

    // EkoYıldız Otomatik Rol Kurtarma (Bot Yeniden Başlatılınca)
    const { RESTORE_ROLES_ON_START } = require('../../config');
    if (RESTORE_ROLES_ON_START) {
      const { autoRestoreRoles } = require('../services/ekoRoleRestore');
      autoRestoreRoles(client).catch(err => {
        console.error('[ekoRoleRestore] Hata:', err);
      });
    }

    // EkoYıldız Gelişmiş Loglama Sistemini Başlat (Kanalları Otomatik Oluşturur)
    const { initializeEkoLogger } = require('../services/ekoLogger');
    await initializeEkoLogger(client).catch(err => {
      console.error('[ekoLogger] Başlatma Hatası:', err);
    });

    // AI Kanal Sohbet İzleme
    const { startAIChatMonitor } = require('../services/aiChannelChat');
    startAIChatMonitor(client);

    // Karaliste Sistemini Başlat (Dinamik Mesajları Oluşturur/Günceller)
    try {
      const { initializeBlacklist, checkBlacklistCleanup } = require('../services/blacklistService');
      await initializeBlacklist(client);
      await checkBlacklistCleanup(client);

      // Karaliste temizleme interval'i (24 saatte bir)
      setInterval(async () => {
        try {
          await checkBlacklistCleanup(client);
        } catch (err) {
          console.error('[blacklist] Günlük temizleme hatası:', err.message);
        }
      }, 24 * 60 * 60 * 1000);
    } catch (err) {
      console.error('[blacklist] Başlatma Hatası:', err);
    }

    // EkoYıldız Kurallar Sistemini Başlat (Discord Components V2)
    try {
      const { sendEkoYildizRules } = require('../services/rulesService');
      await sendEkoYildizRules(client).catch(err => {
        console.error('[RulesService] Başlatma Hatası:', err.message);
      });
    } catch (err) {
      console.error('[RulesService] Yükleme Hatası:', err.message);
    }

    // İtiraf & Anonim Köprü Sistemini Başlat (Discord Components V2)
    try {
      const { ensureConfessionPanel, initConfessionSchedulers } = require('../services/confessionService');
      await ensureConfessionPanel(client).catch(err => {
        console.error('[ConfessionService] Başlatma Hatası:', err.message);
      });
      initConfessionSchedulers(client);
    } catch (err) {
      console.error('[ConfessionService] Yükleme Hatası:', err.message);
    }


    // Sunucu Yetki ve Güvenlik Denetimi (Eko 1031620522406072350 Kontrolü)
    try {
      const { auditAllGuilds } = require("../services/guildAuthService");
      await auditAllGuilds(client);
    } catch (err) {
      console.error("[guildAuthService] Guild audit hatası:", err.message);
    }

    // İlk defaya mahsus personele yeni gamification sistemi tanıtım mesajı at
    const { sendSystemUpdateNotification, sendV6WelcomeNotification } = require('../services/staffSystem');
    sendSystemUpdateNotification(client);
    // V6.0 interaktif hoşgeldin bildirimi (tek seferlik)
    setTimeout(() => sendV6WelcomeNotification(client), 5000);

    // ── Reklam Sepet Kurtarma & 24 Saatlik Takip Zamanlayıcısı ─────────────
    try {
      const { startMonitoring } = require('../ekoyildiz/services/monitorService');
      startMonitoring(client);
    } catch (err) {
      console.warn('[EkoYildiz Monitor] Başlatılamadı:', err.message);
    }

    try {
      const { checkAbandonedReklamTickets } = require('../services/reklamTicketService');
      // İlk kontrol 1 dakika sonra, ardından her 30 dakikada bir
      setTimeout(() => checkAbandonedReklamTickets(client).catch(() => {}), 60000);
      setInterval(() => {
        checkAbandonedReklamTickets(client).catch(err => {
          console.error('[ReklamAbandonedRecovery] Hatırlatma kontrol hatası:', err.message);
        });
      }, 30 * 60 * 1000);
    } catch (err) {
      console.warn('[ReklamAbandonedRecovery] Başlatılamadı:', err.message);
    }

    // XP Çekiliş Scheduler
    setInterval(async () => {
      try {
        const Giveaway = require('../../models/Giveaway');
        const StaffProgress = require('../../models/StaffProgress');
        const activeGiveaways = await Giveaway.find({ isActive: true, endsAt: { $lte: new Date() } });

        for (const giveaway of activeGiveaways) {
          giveaway.isActive = false;

          if (giveaway.participants.length > 0) {
            // Rastgele kazanan seç
            const winnerId = giveaway.participants[Math.floor(Math.random() * giveaway.participants.length)];
            giveaway.winners.push(winnerId);

            // Ödülü ver
            const p = await StaffProgress.findOne({ userId: winnerId });
            if (p) {
              p.gamification = p.gamification || {};
              p.gamification.currentXP = (p.gamification.currentXP || 0) + giveaway.xpAmount;
              p.gamification.totalPoints = (p.gamification.totalPoints || 0) + giveaway.xpAmount; // veya farklı bir oran
              await p.save();
            }

            // Kanala mesaj gönder
            const channel = await client.channels.fetch(giveaway.channelId).catch(() => null);
            if (channel) {
              channel.send(`🎉 **TEBRİKLER <@${winnerId}>!** Rütbe XP'si çekilişini kazandın ve **${giveaway.xpAmount} XP** hesabına eklendi!`);
            }
          } else {
            const channel = await client.channels.fetch(giveaway.channelId).catch(() => null);
            if (channel) {
              channel.send(`😢 Maalesef **${giveaway.xpAmount} XP** ödüllü çekilişe kimse katılmadı.`);
            }
          }
          await giveaway.save();
        }
      } catch (err) {
        console.error('[GiveawayScheduler] Hata:', err.message);
      }
    }, 60 * 1000); // Dakikada bir kontrol et

    // ── Bot Durumunu (Presence) 15 saniyede bir değiştir ──────────────────
    try {
      const { ActivityType } = require('discord.js');
      const statuses = [
        "Ben Sentara! 🤖",
        "EkoYıldız'ın 1 NUMARALI ASİSTANI! 🌟",
        "Sana yardım etmek için buradayım! 💪",
        "Sorunların benim için küçük! 🔧",
        "7/24 hizmetinizdeyim! ⏰",
        "Her sorunun bir çözümü var! 🎯",
        "Destek sisteminin kalbi ben! ❤️",
        "Hızlı, güvenilir, her zaman hazır! ⚡",
        "Sorularını bana bırak! 📩",
        "EkoYıldız ailesiyle gurur duyuyorum! 🏆",
        "Ticket aç, gerisini ben hallederim! 🎫",
        "Yapay zeka gücüyle buradayım! 🧠",
        "Sorunun ne olursa olsun yanındayım! 🛡️",
        "En iyi destek deneyimi için Sentara! ✨",
        "Beklemeden, hızlıca çözüm üretiyorum! 🚀"
      ];
      let statusIndex = 0;

      const updateBotPresence = () => {
        client.user.setPresence({
          activities: [{
            name: "custom",
            state: statuses[statusIndex],
            type: ActivityType.Custom
          }],
          status: 'online'
        });
        statusIndex = (statusIndex + 1) % statuses.length;
      };

      updateBotPresence();
      setInterval(updateBotPresence, 15000);
    } catch (err) {
      console.error("[Presence] Error setting bot presence:", err.message);
    }

    // Bilmece sistemi durumunu geri yükle
    try {
      const { initializeRiddleState } = require("../services/riddleService");
      await initializeRiddleState(client);
    } catch (err) {
      console.error("[RiddleService] Başlatma hatası:", err.message);
    }
  });

  // ── Sunucuya katılan üyeye doğrulanmamış rolü ver ──────────────────────────
  client.on("guildMemberAdd", async (member) => {
    try {
      if (member.user.bot) return;

      // Günlük Sunucu Analizi (RobloxLand & EkoYıldız Giriş Takibi)
      try {
        const { recordMemberJoin } = require('../services/serverDailyAnalyticsService');
        recordMemberJoin(member.guild.id, member.id);
      } catch (_) {}

      // AI konus rol iadesi
      try {
        const { restoreKonusRoles } = require('../services/aiTalkService');
        await restoreKonusRoles(member, client);
      } catch (err) {
        console.error('[guildMemberAdd] restoreKonusRoles hatası:', err.message);
      }

      // RobloxLand EkoYıldız Özel Daveti (eJ2dPBXT4R) ve 2X Seviye Bonusu
      try {
        const { handleMemberJoinInvite } = require('../services/robloxLandInviteService');
        await handleMemberJoinInvite(member, client);
      } catch (invErr) {
        console.error('[guildMemberAdd] RobloxLand invite tracking error:', invErr.message);
      }

      const { TARGET_GUILD_ID, UNVERIFIED_ROLE_ID, TMT_GUILD_ID, TMT_UNVERIFIED_ROLE_ID, GUILD2_ID } = require("../../config");
      const { PermissionFlagsBits } = require('discord.js');

      let targetRoleId = null;
      if (member.guild.id === TARGET_GUILD_ID) {
        targetRoleId = UNVERIFIED_ROLE_ID;
      } else if (member.guild.id === TMT_GUILD_ID) {
        targetRoleId = TMT_UNVERIFIED_ROLE_ID;
        const { logTMTMemberJoin } = require("../services/tmtLogger");
        logTMTMemberJoin(member);
      } else if (member.guild.id === GUILD2_ID) {
        const { logEkoMemberJoin } = require("../services/ekoLogger");
        logEkoMemberJoin(member);
        return;
      } else {
        return;
      }

      if (!targetRoleId) {
        console.warn(`[guildMemberAdd] Unverified role not configured for guild ${member.guild.id}`);
        return;
      }

      // Check bot permissions
      const botMember = await member.guild.members.fetchMe().catch(err => {
        console.error('[guildMemberAdd] Cannot fetch bot member:', err.code);
        return null;
      });

      if (!botMember) {
        console.error('[guildMemberAdd] Bot member object is null');
        return;
      }

      if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
        console.error('[guildMemberAdd] ⚠️ Bot missing ManageRoles permission');
        return;
      }

      const role = member.guild.roles.cache.get(targetRoleId);
      if (!role) {
        console.warn(`[guildMemberAdd] Role ${targetRoleId} not found in guild`);
        return;
      }

      await member.roles.add(role, "Yeni üye — doğrulanmamış").catch(err => {
        console.error(`[guildMemberAdd] Cannot add role to ${member.user.tag}:`, err.code, err.message);
        if (err.code === 'DiscordAPIError[50] Missing permissions') {
          console.error('[guildMemberAdd] ⚠️ Bot has insufficient permissions');
        }
      });

      console.log(`[guildMemberAdd] ${member.user.tag} → doğrulanmamış rolü verildi`);
    } catch (err) {
      console.error("[guildMemberAdd] Fatal error:", err.message);
    }
  });

  client.on("autoModerationActionExecution", async (execution) => {
    try {
      const { TMT_GUILD_ID } = require("../../config");
      if (execution.guild.id === TMT_GUILD_ID) {
        const { AutoModerationActionType } = require("discord.js");
        const { handleTMTAutoModViolation, undoTMTFalsePositive } = require("../services/tmtWarningSystem");
        const { checkStrictRuleExecution } = require("../services/tmtAutomodService");

        // Discord bir mesajı engellediğinde bot kendisi de kontrol eder: yasaklı kelime mesajda
        // KENDİ BAŞINA geçmiyorsa (başka bir kelimenin içindeyse) susturma otomatik kaldırılır, uyarı yazılmaz.
        const rule = await execution.guild.autoModerationRules.fetch(execution.ruleId).catch(() => null);
        const verdict = rule ? checkStrictRuleExecution(rule.name, execution.content) : null;
        if (verdict?.falsePositive) {
          await undoTMTFalsePositive(execution, verdict);
          return;
        }

        // Discord her eylem (engelle + sustur) için ayrı olay gönderir; uyarı yalnızca bir kez sayılsın.
        if (execution.action?.type === AutoModerationActionType.BlockMessage) {
          await handleTMTAutoModViolation(execution, client);
        }

        // Not: 1.0 Kişisel Bilgiler için otomatik ban kapalı. Telefon regex'i herhangi bir 10 haneli
        // sayıyı (ör. yapıştırılan Discord ID'leri) yakalayabildiği için masum kişileri banlayabilirdi;
        // Discord mesajı zaten engelliyor.
      }

      // ── Gizli Başarım: İsyankar (AutoMod'a Yakalananlar) ──
      if (execution.guild.id === '1367646464804655104') {
        try {
          const mainGuild = await client.guilds.fetch('1367646464804655104').catch(() => null);
          if (mainGuild) {
            const memberToReward = await mainGuild.members.fetch(execution.userId).catch(() => null);
            if (memberToReward && !memberToReward.user.bot) {
              let rebelRole = mainGuild.roles.cache.find(r => r.name === '🤡 İsyankar');
              if (!rebelRole) {
                rebelRole = await mainGuild.roles.create({
                  name: '🤡 İsyankar',
                  color: '#e74c3c', // Kırmızı
                  hoist: false,
                  position: 1,
                  reason: 'Gizli Başarım Sistemi'
                });
              }
              if (rebelRole && !memberToReward.roles.cache.has(rebelRole.id)) {
                await memberToReward.roles.add(rebelRole.id).catch(() => { });
                memberToReward.send('🎉 **Gizli Başarım Kazanıldı: İsyankar!**\nAutoMod\'un filtrelerine takılarak asi ruhunu gösterdin ve `🤡 İsyankar` rolünü kazandın!').catch(() => { });
              }
            }
          }
        } catch (_) { }
      }
    } catch (err) {
      console.error("AutoMod execution hatası:", err);
    }
  });

  client.on("guildMemberRemove", async (member) => {
    try {
      try {
        const { recordMemberLeave } = require('../services/serverDailyAnalyticsService');
        recordMemberLeave(member.guild.id, member.id);
      } catch (_) {}
      // ── Eko Yıldız (1031620522406072350) Sunucudan Çıktı/Atıldı mı? ───────────
      if (member.id === "1031620522406072350") {
        const { handleUnauthorizedGuild } = require("../services/guildAuthService");
        await handleUnauthorizedGuild(member.guild, "Eko Yıldız sunucudan ayrıldı veya atıldı.");
        return;
      }

      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (member.guild.id === TMT_GUILD_ID) {
        const { logTMTMemberLeave } = require("../services/tmtLogger");
        logTMTMemberLeave(member);

        // ── GİZLİ BAŞARIM: Sadık Yıldız ──
        // Kullanıcı TMT'den kendi isteğiyle çıktıysa ve EkoYıldız ana sunucusunda varsa ona başarım ver
        try {
          // Sadece kendi isteğiyle ayrılanlar: atılan/banlanan kişiye "sadakat" ödülü verilmez
          const { AuditLogEvent } = require("discord.js");
          let wasRemovedByStaff = false;
          for (const type of [AuditLogEvent.MemberKick, AuditLogEvent.MemberBanAdd]) {
            const logs = await member.guild.fetchAuditLogs({ type, limit: 5 }).catch(() => null);
            if (logs?.entries.some(e => e.target?.id === member.id && Date.now() - e.createdTimestamp < 30_000)) {
              wasRemovedByStaff = true;
              break;
            }
          }
          const mainGuild = wasRemovedByStaff ? null : await client.guilds.fetch('1367646464804655104').catch(() => null);
          if (mainGuild) {
            const memberToReward = await mainGuild.members.fetch(member.id).catch(() => null);
            if (memberToReward) {
              let loyalRole = mainGuild.roles.cache.find(r => r.name === '⭐ Sadık Yıldız');
              if (!loyalRole) {
                loyalRole = await mainGuild.roles.create({
                  name: '⭐ Sadık Yıldız',
                  color: '#f39c12', // Turuncu/Sarımtırak
                  hoist: false,
                  position: 1, // En altta olması için
                  reason: 'Gizli Başarım Sistemi'
                });
              }
              if (loyalRole && !memberToReward.roles.cache.has(loyalRole.id)) {
                await memberToReward.roles.add(loyalRole.id).catch(() => { });
                memberToReward.send('🎉 **Gizli Başarım Kazanıldı: Sadık Yıldız!**\nRakip / Diğer sunucular yerine EkoYıldız sadakatinizi gösterdiğiniz için `⭐ Sadık Yıldız` rolünü kazandınız!').catch(() => { });
              }
            }
          }
        } catch (e) {
          console.error('[guildMemberRemove] Sadık Yıldız başarım hatası:', e.message);
        }
      } else if (member.guild.id === GUILD2_ID) {
        const { logEkoMemberLeave } = require("../services/ekoLogger");
        logEkoMemberLeave(member);

        // Sunucudan çıkan yetkiliyi veritabanında inaktif/dismissed yap
        const StaffProgress = require("../../models/StaffProgress");
        const p = await StaffProgress.findOne({ userId: member.id, status: "active" }).catch(() => null);
        if (p) {
          p.status = 'dismissed';
          p.dismissedAt = new Date();
          p.dismissReason = 'Sunucudan ayrılma (Otomatik Senkronizasyon)';
          await p.save().catch(() => { });
          console.log(`[staffSystem] Auto-dismissed user ${member.id} during leave due to leaving the server.`);
        }
      }
    } catch (err) {
      console.error("guildMemberRemove hatası:", err);
    }
  });

  client.on("guildMemberAdd", async (member) => {
    try {
      if (member.user.bot) return;
      // 1. Veritabanı Ban Kontrolü ve Otomatik Cezalandırma
      const User = require("../../models/User");
      const dbUser = await User.findOne({ discordId: member.id });
      if (dbUser && dbUser.isJailed) {
        let hapisRole = member.guild.roles.cache.find(r => r.name.toLowerCase() === "hapis");
        if (!hapisRole) {
          hapisRole = await member.guild.roles.create({
            name: "Hapis",
            color: "#808080",
            reason: "Hapis cezası için sistem tarafından otomatik oluşturuldu.",
            position: 1
          }).catch(() => null);
          if (hapisRole) {
            const { setupHapisRoleOverwrites } = require("../services/jailService");
            await setupHapisRoleOverwrites(member.guild, hapisRole);
          }
        }
        if (hapisRole) {
          const editableRoles = member.roles.cache.filter(role =>
            role.id !== member.guild.id && !role.managed && role.editable && role.id !== hapisRole.id
          );
          if (editableRoles.size > 0) {
            await member.roles.remove(Array.from(editableRoles.keys())).catch(() => { });
          }
          await member.roles.add(hapisRole, "Hapisten kaçış engellendi (Yeniden giriş)").catch(() => { });
          console.log(`[AutoJail] Re-jailed user ${member.id} (${member.user.tag}) on join.`);
          return;
        }
      }
      if (dbUser && dbUser.isBanned) {
        const seviye = dbUser.banLevel || "high";
        const sebep = dbUser.banReason || "Veritabanı Ban Kaydı";

        if (seviye === "very_high" || seviye === "high") {
          await member.ban({ reason: `Otomatik Veritabanı Banı (${seviye}): ${sebep}` }).catch(() => { });
          console.log(`[AutoBan] Banned user ${member.id} (${member.user.tag}) on join.`);
          return;
        } else if (seviye === "medium") {
          const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
          const isMain = member.guild.id === TMT_GUILD_ID || member.guild.id === GUILD2_ID;
          if (isMain) {
            await member.ban({ reason: `Otomatik Veritabanı Banı (Orta): ${sebep}` }).catch(() => { });
            console.log(`[AutoBan] Banned user ${member.id} (${member.user.tag}) on join (main guild).`);
            return;
          } else {
            await member.kick(`Otomatik Veritabanı Cezası (Orta): ${sebep}`).catch(() => { });
            console.log(`[AutoBan] Kicked user ${member.id} (${member.user.tag}) on join.`);
            return;
          }
        } else if (seviye === "low") {
          await member.kick(`Otomatik Veritabanı Cezası (Düşük): ${sebep}`).catch(() => { });
          console.log(`[AutoBan] Kicked user ${member.id} (${member.user.tag}) on join.`);
          return;
        } else if (seviye === "very_low") {
          const editableRoles = member.roles.cache.filter(role =>
            role.id !== member.guild.id && !role.managed && role.editable
          );
          if (editableRoles.size > 0) {
            await member.roles.remove(Array.from(editableRoles.keys())).catch(() => { });
          }
          const namesToSearch = ["üye", "member", "personel", "onaylı", "onaylanmış hesap", "kullanıcı"];
          let basicRole = null;
          for (const name of namesToSearch) {
            const role = member.guild.roles.cache.find(r => r.name.toLowerCase() === name && !r.managed);
            if (role) {
              basicRole = role;
              break;
            }
          }
          if (basicRole) {
            await member.roles.add(basicRole, `Otomatik Veritabanı Cezası (Çok Düşük): ${sebep}`).catch(() => { });
          }
          console.log(`[AutoBan] Reset roles for user ${member.id} on join.`);
          return;
        }
      }

      // 2. Normal Giriş İşlemleri
      const { GUILD2_ID } = require("../../config");
      if (member.guild.id === GUILD2_ID) {
        // Sunucuya yeni giren herkese Yavru Dinazor rolünü ver (Zorunlu ilk rol - Hapistekiler Hariç)
        const level0Role = '1518692402884378825';
        const isJailedOnAdd = dbUser && dbUser.isJailed;
        if (!isJailedOnAdd && !member.roles.cache.has(level0Role)) {
          await member.roles.add(level0Role, "Zorunlu Yavru Dinazor İlk Rolü").catch(err => {
            console.error("[guildMemberAdd] Yavru Dinazor rolü verilirken hata:", err.message);
          });
        }
      }
    } catch (err) {
      console.error("guildMemberAdd hatası:", err);
    }
  });

  client.on("guildMemberUpdate", async (oldMember, newMember) => {
    try {
      // ── HAPİS & YAVRU DİNAZOR ROL KONTROLÜ (Otomatik Çıkarma) ──
      const { isProtectedUser: isProtMember, isAutomodExempt: isExemptMember } = require("../services/profanityAutomodService");
      if (isProtMember(newMember.id) || isExemptMember(newMember)) {
        const hapisRole = newMember.roles.cache.find(r => r.name.toLowerCase().includes('hapis'));
        if (hapisRole) {
          await newMember.roles.remove(hapisRole, 'Korumalı/yetkili kullanıcıya Hapis rolü verilemez (otomatik kaldırıldı)').catch(() => { });
        }
      }
      const YAVRU_DINAZOR_ROLE_ID = '1518692402884378825';
      const hasHapisRole = newMember.roles.cache.some(r => r.name.toLowerCase().includes('hapis'));
      if (hasHapisRole && newMember.roles.cache.has(YAVRU_DINAZOR_ROLE_ID)) {
        await newMember.roles.remove(YAVRU_DINAZOR_ROLE_ID, 'Hapis rolü alındığı için Yavru Dinazor rolü otomatik çıkarıldı.').catch(() => { });
        console.log(`[HapisAutoFilter] Removed Yavru Dinazor role from jailed user ${newMember.user.tag}`);
      }
      // ── Mute Tracker (Susturma Takibi) ──
      const oldTimeout = oldMember.communicationDisabledUntil;
      const newTimeout = newMember.communicationDisabledUntil;
      if (newTimeout && (!oldTimeout || newTimeout.getTime() !== oldTimeout.getTime())) {
        const now = Date.now();
        // Zaten susturulmuş birinin süresinin uzatılması/değişmesi yeni bir susturma sayılmaz
        const wasAlreadyMuted = oldTimeout && oldTimeout.getTime() > now;
        if (newTimeout.getTime() > now && !wasAlreadyMuted) {
          const User = require("../../models/User");
          let dbUser = await User.findOne({ discordId: newMember.id });
          if (!dbUser) {
            dbUser = new User({ discordId: newMember.id, discordUsername: newMember.user.tag });
          }

          if (!dbUser.lastMuteCountedAt || (now - new Date(dbUser.lastMuteCountedAt).getTime()) > 5000) {
            // Son susturmanın üzerinden 30 gün geçtiyse sayaç sıfırlanır (eski cezalar ömür boyu birikmesin)
            const MUTE_RESET_MS = 30 * 24 * 60 * 60 * 1000;
            if (dbUser.lastMuteCountedAt && (now - new Date(dbUser.lastMuteCountedAt).getTime()) > MUTE_RESET_MS) {
              dbUser.muteCount = 0;
            }
            dbUser.muteCount = (dbUser.muteCount || 0) + 1;
            dbUser.lastMuteCountedAt = new Date();
            await dbUser.save();

            console.log(`[MuteTracker] ${newMember.user.tag} susturuldu. Ceza sayısı: ${dbUser.muteCount}`);

            // Log this to the moderation punishment log channel (1518693023934844959)
            const { EKOYILDIZ_MOD_CEZA_LOG_CHANNEL_ID } = require("../../config");
            const cezaChannelId = EKOYILDIZ_MOD_CEZA_LOG_CHANNEL_ID || "1518693023934844959";
            const logChannel = newMember.guild.channels.cache.get(cezaChannelId)
              || await newMember.guild.channels.fetch(cezaChannelId).catch(() => null);

            if (logChannel && logChannel.isTextBased()) {
              const { EmbedBuilder } = require("discord.js");
              const logEmbed = new EmbedBuilder()
                .setTitle("🔇 SUSTURMA CEZASI ALGILANDI")
                .setColor(0xe67e22)
                .addFields(
                  { name: "👤 Cezalandırılan Üye", value: `${newMember.toString()} (\`${newMember.user.tag}\`)`, inline: true },
                  { name: "📊 Susturma Sayısı (30 gün)", value: `**${dbUser.muteCount} / 3 (Kick) / 6 (Ban)**`, inline: true },
                  { name: "🕒 Bitiş", value: `<t:${Math.floor(newTimeout.getTime() / 1000)}:R>`, inline: true }
                )
                .setTimestamp();
              await logChannel.send({ embeds: [logEmbed] }).catch(() => { });
            }

            // Check if muteCount is 3 (Kick)
            if (dbUser.muteCount === 3) {
              if (newMember.kickable) {
                await newMember.send(`⚠️ **3 kez susturulduğunuz için sunucudan atıldınız!**`).catch(() => { });
                await newMember.kick("3 kez susturulduğu için otomatik atıldı.").catch(err => console.error("[MuteTracker] Kick error:", err.message));

                if (logChannel && logChannel.isTextBased()) {
                  const { EmbedBuilder } = require("discord.js");
                  const kickEmbed = new EmbedBuilder()
                    .setTitle("👢 OTOMATİK ATILMA (3 SUSTURMA)")
                    .setColor(0xe74c3c)
                    .setDescription(`👤 **Kullanıcı:** ${newMember.toString()} (\`${newMember.user.tag}\`)\n⚠️ **Durum:** 3. kez susturulduğu için sunucudan atıldı.`)
                    .setTimestamp();
                  await logChannel.send({ embeds: [kickEmbed] }).catch(() => { });
                }
              }
            }
            // Check if muteCount is 6 (Ban)
            else if (dbUser.muteCount >= 6) {
              if (newMember.bannable) {
                await newMember.send(`❌ **6 kez susturulduğunuz için sunucudan yasaklandınız (BAN)!**`).catch(() => { });
                await newMember.ban({ reason: "6 kez susturulduğu için otomatik yasaklandı (BAN)." }).catch(err => console.error("[MuteTracker] Ban error:", err.message));

                if (logChannel && logChannel.isTextBased()) {
                  const { EmbedBuilder } = require("discord.js");
                  const banEmbed = new EmbedBuilder()
                    .setTitle("🔨 OTOMATİK BAN (6 SUSTURMA)")
                    .setColor(0xc0392b)
                    .setDescription(`👤 **Kullanıcı:** ${newMember.toString()} (\`${newMember.user.tag}\`)\n❌ **Durum:** 6. kez susturulduğu için sunucudan banlandı.`)
                    .setTimestamp();
                  await logChannel.send({ embeds: [banEmbed] }).catch(() => { });
                }
              }
            }
          }
        }
      }

      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (newMember.guild.id === TMT_GUILD_ID) {
        const { logTMTMemberUpdate } = require("../services/tmtLogger");
        logTMTMemberUpdate(oldMember, newMember);

        // TMT otomatik katman çizgi (ayırıcı) rol sistemi
        const rolesChanged = !oldMember.roles.cache.equals(newMember.roles.cache);
        if (rolesChanged) {
          const { enforceTmtRoleDividers } = require("../services/tmtDividerService");
          await enforceTmtRoleDividers(newMember).catch(err => {
            console.error("[guildMemberUpdate] enforceTmtRoleDividers error:", err.message);
          });
        }
      } else if (newMember.guild.id === GUILD2_ID) {
        const { logEkoMemberUpdate } = require("../services/ekoLogger");
        logEkoMemberUpdate(oldMember, newMember);

        // Boost detection to reward server boosters
        const startedBoosting = !oldMember.premiumSince && newMember.premiumSince;
        if (startedBoosting) {
          const { handleBoosterReward } = require("../services/frogLevel");
          await handleBoosterReward(newMember).catch(err => {
            console.error("[guildMemberUpdate] handleBoosterReward error:", err.message);
          });
        }

        // Roles changed detection to enforce level/family rules & school contract logic
        const rolesChanged = !oldMember.roles.cache.equals(newMember.roles.cache);
        if (rolesChanged) {
          const { enforceFrogRoles } = require("../services/frogLevel");
          await enforceFrogRoles(newMember).catch(err => {
            console.error("[guildMemberUpdate] enforceFrogRoles error:", err.message);
          });
          const { enforceRoleDividers } = require("../services/dividerService");
          await enforceRoleDividers(newMember).catch(err => {
            console.error("[guildMemberUpdate] enforceRoleDividers error:", err.message);
          });

          // Check if Mod role was added or removed
          const MOD_ROLE_ID = process.env.MOD_ROLE_ID || '1518692389169135666';
          const gainedModRole = !oldMember.roles.cache.has(MOD_ROLE_ID) && newMember.roles.cache.has(MOD_ROLE_ID);
          const lostModRole = oldMember.roles.cache.has(MOD_ROLE_ID) && !newMember.roles.cache.has(MOD_ROLE_ID);

          if (gainedModRole && newMember.id !== '1031620522406072350') {
            const StaffProgress = require("../../models/StaffProgress");
            const p = await StaffProgress.findOne({ userId: newMember.id });
            if (p && p.status === 'active' && (!p.schoolSystem || p.schoolSystem.status === 'none')) {
              const { sendContractDM } = require("../services/moderatorSchool");
              await sendContractDM(newMember.id, client).catch(() => {});
            } else if (!p || p.status !== 'active') {
              console.log(`[guildMemberUpdate] ${newMember.user.tag} mod rolü aldı fakat personel sisteminde (StaffProgress) aktif kaydı yok. Selin asistan mesajı engellendi.`);
            }
          }

          if (lostModRole) {
            const StaffProgress = require("../../models/StaffProgress");
            const p = await StaffProgress.findOne({ userId: newMember.id });
            if (p) {
              p.status = 'inactive';
              if (p.schoolSystem) p.schoolSystem.status = 'none';
              await p.save().catch(() => {});
              console.log(`[guildMemberUpdate] ${newMember.user.tag} mod rolünü bıraktı. Personel ve Okul durumu pasife alındı.`);
            }
          }
        }
      }
    } catch (err) {
      console.error("guildMemberUpdate hatası:", err);
    }
  });
  client.on("messageDelete", async (message) => {
    try {
      if (message.partial) return;
      const { trackMessageDelete } = require("../services/robloxLandAchievementService");
      await trackMessageDelete(message);
      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (message.guild && message.guild.id === TMT_GUILD_ID && !message.author?.bot) {
        const { logTMTMessageDelete } = require("../services/tmtLogger");
        logTMTMessageDelete(message);
      } else if (message.guild && message.guild.id === GUILD2_ID && !message.author?.bot) {
        const { logEkoMessageDelete } = require("../services/ekoLogger");
        logEkoMessageDelete(message);
      }
    } catch (err) {
      console.error("messageDelete hatası:", err);
    }
  });

  const editorTracker = new Map();

  client.on("messageUpdate", async (oldMessage, newMessage) => {
    try { require('../services/timeCapsuleService').updateIfCapsule(newMessage); } catch (_) { }
    try {
      if (oldMessage.partial || newMessage.partial) return;
      if (oldMessage.content !== newMessage.content) {
        const { trackMessageEdit } = require("../services/robloxLandAchievementService");
        await trackMessageEdit(newMessage);
      }
      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (newMessage.guild && newMessage.guild.id === TMT_GUILD_ID && !newMessage.author?.bot && oldMessage.content !== newMessage.content) {
        const { logTMTMessageUpdate } = require("../services/tmtLogger");
        logTMTMessageUpdate(oldMessage, newMessage);
      } else if (newMessage.guild && newMessage.guild.id === GUILD2_ID && !newMessage.author?.bot && oldMessage.content !== newMessage.content) {
        const { logEkoMessageUpdate } = require("../services/ekoLogger");
        logEkoMessageUpdate(oldMessage, newMessage);
      }

      // ── Gizli Başarım: Kararsız (Mesaj Düzenleme) ──
      if (newMessage.guild && newMessage.guild.id === '1367646464804655104' && !newMessage.author?.bot && oldMessage.content !== newMessage.content) {
        const uId = newMessage.author.id;
        const { incrementTracker } = require('../services/achievementManager');
        let edits = await incrementTracker(uId, 'editorEdits');

        if (edits === 15) {
          try {
            const mainGuild = await client.guilds.fetch('1367646464804655104').catch(() => null);
            if (mainGuild) {
              const memberToReward = await mainGuild.members.fetch(uId).catch(() => null);
              if (memberToReward) {
                let editorRole = mainGuild.roles.cache.find(r => r.name === '💌 Kararsız');
                if (!editorRole) {
                  editorRole = await mainGuild.roles.create({
                    name: '💌 Kararsız',
                    color: '#e67e22', // Turuncu
                    hoist: false,
                    position: 1,
                    reason: 'Gizli Başarım Sistemi'
                  });
                }
                if (editorRole && !memberToReward.roles.cache.has(editorRole.id)) {
                  await memberToReward.roles.add(editorRole.id).catch(() => { });
                  newMessage.author.send('🎉 **Gizli Başarım Kazanıldı: Kararsız!**\nBugün 15 kez mesaj düzenleyerek ne kadar kararsız olduğunu kanıtladın ve `💌 Kararsız` rolünü kazandın!').catch(() => { });
                }
              }
            }
          } catch (_) { }
        }
      }
    } catch (err) {
      console.error("messageUpdate hatası:", err);
    }
  });

  client.on("roleCreate", async (role) => {
    try {
      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (role.guild.id === TMT_GUILD_ID) {
        const { logTMTRoleCreate } = require("../services/tmtLogger");
        logTMTRoleCreate(role);
      } else if (role.guild.id === GUILD2_ID) {
        const { logEkoRoleCreate } = require("../services/ekoLogger");
        logEkoRoleCreate(role);
      }
    } catch (err) {
      console.error("roleCreate hatası:", err);
    }
  });

  client.on("roleDelete", async (role) => {
    try {
      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (role.guild.id === TMT_GUILD_ID) {
        const { logTMTRoleDelete } = require("../services/tmtLogger");
        logTMTRoleDelete(role);
      } else if (role.guild.id === GUILD2_ID) {
        const { logEkoRoleDelete } = require("../services/ekoLogger");
        logEkoRoleDelete(role);
      }
    } catch (err) {
      console.error("roleDelete hatası:", err);
    }
  });

  client.on("roleUpdate", async (oldRole, newRole) => {
    try {
      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (newRole.guild.id === TMT_GUILD_ID) {
        const { logTMTRoleUpdate } = require("../services/tmtLogger");
        logTMTRoleUpdate(oldRole, newRole);
      } else if (newRole.guild.id === GUILD2_ID) {
        const { logEkoRoleUpdate } = require("../services/ekoLogger");
        logEkoRoleUpdate(oldRole, newRole);
      }
    } catch (err) {
      console.error("roleUpdate hatası:", err);
    }
  });

  client.on("emojiCreate", async (emoji) => {
    try {
      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (emoji.guild.id === TMT_GUILD_ID) {
        const { logTMTEmojiCreate } = require("../services/tmtLogger");
        logTMTEmojiCreate(emoji);
      } else if (emoji.guild.id === GUILD2_ID) {
        const { logEkoEmojiCreate } = require("../services/ekoLogger");
        logEkoEmojiCreate(emoji);
      }
    } catch (err) {
      console.error("emojiCreate hatası:", err);
    }
  });

  client.on("emojiDelete", async (emoji) => {
    try {
      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (emoji.guild.id === TMT_GUILD_ID) {
        const { logTMTEmojiDelete } = require("../services/tmtLogger");
        logTMTEmojiDelete(emoji);
      } else if (emoji.guild.id === GUILD2_ID) {
        const { logEkoEmojiDelete } = require("../services/ekoLogger");
        logEkoEmojiDelete(emoji);
      }
    } catch (err) {
      console.error("emojiDelete hatası:", err);
    }
  });

  client.on("emojiUpdate", async (oldEmoji, newEmoji) => {
    try {
      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (newEmoji.guild.id === TMT_GUILD_ID) {
        const { logTMTEmojiUpdate } = require("../services/tmtLogger");
        logTMTEmojiUpdate(oldEmoji, newEmoji);
      } else if (newEmoji.guild.id === GUILD2_ID) {
        const { logEkoEmojiUpdate } = require("../services/ekoLogger");
        logEkoEmojiUpdate(oldEmoji, newEmoji);
      }
    } catch (err) {
      console.error("emojiUpdate hatası:", err);
    }
  });

  client.on("channelCreate", async (channel) => {
    try {
      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (channel.guild && channel.guild.id === TMT_GUILD_ID) {
        const { logTMTChannelCreate } = require("../services/tmtLogger");
        logTMTChannelCreate(channel);
      } else if (channel.guild && channel.guild.id === GUILD2_ID) {
        const { logEkoChannelCreate } = require("../services/ekoLogger");
        logEkoChannelCreate(channel);
      }

      const { handleArchiveChannel } = require("../services/archiveService");
      await handleArchiveChannel(channel);
    } catch (err) {
      console.error("channelCreate hatası:", err);
    }
  });

  client.on("channelDelete", async (channel) => {
    try {
      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (channel.guild && channel.guild.id === TMT_GUILD_ID) {
        require("../services/tmtTicketArchive").onChannelDelete(channel).catch(() => { });
        const { logTMTChannelDelete } = require("../services/tmtLogger");
        logTMTChannelDelete(channel);
      } else if (channel.guild && channel.guild.id === GUILD2_ID) {
        const { logEkoChannelDelete } = require("../services/ekoLogger");
        logEkoChannelDelete(channel);
      }
    } catch (err) {
      console.error("channelDelete hatası:", err);
    }
  });

  client.on("channelUpdate", async (oldChannel, newChannel) => {
    try {
      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (newChannel.guild && newChannel.guild.id === TMT_GUILD_ID) {
        const { logTMTChannelUpdate } = require("../services/tmtLogger");
        logTMTChannelUpdate(oldChannel, newChannel);
      } else if (newChannel.guild && newChannel.guild.id === GUILD2_ID) {
        const { logEkoChannelUpdate } = require("../services/ekoLogger");
        logEkoChannelUpdate(oldChannel, newChannel);
      }

      const { handleArchiveChannel } = require("../services/archiveService");
      await handleArchiveChannel(newChannel);
    } catch (err) {
      console.error("channelUpdate hatası:", err);
    }
  });

  client.on("messageReactionAdd", async (reaction, user) => {
    try {
      if (reaction.partial) {
        try { await reaction.fetch(); } catch (_) { return; }
      }

      // Bilmece sistemi tepki kontrolü
      try {
        const { handleRiddleReaction } = require("../services/riddleService");
        await handleRiddleReaction(reaction, user);
      } catch (err) {
        console.error("handleRiddleReaction hatası:", err);
      }

      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (reaction.message.guild && reaction.message.guild.id === TMT_GUILD_ID) {
        const { logTMTReactionAdd } = require("../services/tmtLogger");
        logTMTReactionAdd(reaction, user);
      } else if (reaction.message.guild && reaction.message.guild.id === GUILD2_ID) {
        const { logEkoReactionAdd } = require("../services/ekoLogger");
        logEkoReactionAdd(reaction, user);
      }

      // ── Gizli Başarım: Tepki Kolik ──
      if (reaction.message.guild && reaction.message.guild.id === '1367646464804655104' && !user.bot) {
        const uId = user.id;
        const { incrementTracker } = require('../services/achievementManager');
        let reactions = await incrementTracker(uId, 'reactionCount');

        if (reactions === 50) {
          try {
            const mainGuild = await client.guilds.fetch('1367646464804655104').catch(() => null);
            if (mainGuild) {
              const memberToReward = await mainGuild.members.fetch(uId).catch(() => null);
              if (memberToReward) {
                let reactionRole = mainGuild.roles.cache.find(r => r.name === '👍 Tepki Kolik');
                if (!reactionRole) {
                  reactionRole = await mainGuild.roles.create({
                    name: '👍 Tepki Kolik',
                    color: '#f39c12', // Turuncu Sarısı
                    hoist: false,
                    position: 1,
                    reason: 'Gizli Başarım Sistemi'
                  });
                }
                if (reactionRole && !memberToReward.roles.cache.has(reactionRole.id)) {
                  await memberToReward.roles.add(reactionRole.id).catch(() => { });
                  user.send('🎉 **Gizli Başarım Kazanıldı: Tepki Kolik!**\nMesajlara tam 50 kez tepki ekleyerek sohbeti renklendirdiğin için `👍 Tepki Kolik` rolünü kazandın!').catch(() => { });
                }
              }
            }
          } catch (_) { }
        }
      }
    } catch (err) {
      console.error("messageReactionAdd hatası:", err);
    }
  });

  client.on("messageReactionRemove", async (reaction, user) => {
    try {
      if (reaction.partial) {
        try { await reaction.fetch(); } catch (_) { return; }
      }
      const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
      if (reaction.message.guild && reaction.message.guild.id === TMT_GUILD_ID) {
        const { logTMTReactionRemove } = require("../services/tmtLogger");
        logTMTReactionRemove(reaction, user);
      } else if (reaction.message.guild && reaction.message.guild.id === GUILD2_ID) {
        const { logEkoReactionRemove } = require("../services/ekoLogger");
        logEkoReactionRemove(reaction, user);
      }
    } catch (err) {
      console.error("messageReactionRemove hatası:", err);
    }
  });


  // ── Ses kanalı takibi (personel ses dakikası + kurbağa XP) ───────────────────
  // userId → { joinedAt: Date }
  const voiceSessions = new Map();
  const socialButterflyTracker = new Map();
  const ghostTracker = new Map();

  client.on("voiceStateUpdate", async (oldState, newState) => {
    try {
      const member = newState.member || oldState.member;
      if (!member || !member.user || member.user.bot) return;

      const userId = member.id;
      if (!userId) {
        console.warn('[voiceStateUpdate] No user ID found');
        return;
      }

      try {
        const { trackVoiceState } = require("../services/robloxLandAchievementService");
        await trackVoiceState(oldState, newState);
      } catch (achievementErr) {
        console.warn("[RobloxLandAchievements] voice state error:", achievementErr.message);
      }

      // Moderatör Okulu Ses Kanal Kontrolü
      try {
        const { handleSchoolVoiceStateUpdate } = require("../services/moderatorSchool");
        await handleSchoolVoiceStateUpdate(oldState, newState, client);
      } catch (errSchool) {
        console.error('[voiceStateUpdate] handleSchoolVoiceStateUpdate error:', errSchool.message);
      }

      const { GUILD_ID: STAFF_GUILD_ID, ROLES } = require("../services/staffSystem");
      const { FROG_GUILD_ID, onVoiceJoin, onVoiceLeave, addVoiceXP } = require("../services/frogLevel");
      const staffRoleIds = Object.values(ROLES);

      const guildId = newState.guild?.id || oldState.guild?.id;

      const isStaff = guildId === STAFF_GUILD_ID &&
        staffRoleIds.some(rid =>
          rid && !['PERSONEL_ROLE_ID', 'GELISMIS_ROLE_ID', 'SEKRETER_ROLE_ID'].includes(rid)
          && member.roles.cache.has(rid)
        );

      if (!oldState.channelId && newState.channelId) {
        // Sese girdi
        const { TMT_GUILD_ID, GUILD2_ID } = require("../../config");
        if (guildId === TMT_GUILD_ID) {
          const { logTMTVoiceStateUpdate } = require("../services/tmtLogger");
          logTMTVoiceStateUpdate(oldState, newState);
        }
        voiceSessions.set(userId, { joinedAt: Date.now(), guildId });
        if (guildId === FROG_GUILD_ID) onVoiceJoin(userId);

        // ── Sabah Kuşu Başarımı (Ses) ──
        if (guildId === '1367646464804655104') {
          const h = new Date().getHours();
          if (h >= 6 && h < 8) {
            const mainGuild = await client.guilds.fetch('1367646464804655104').catch(() => null);
            if (mainGuild) {
              const memberToReward = await mainGuild.members.fetch(userId).catch(() => null);
              if (memberToReward) {
                let earlyRole = mainGuild.roles.cache.find(r => r.name === '🌅 Sabah Kuşu');
                if (!earlyRole) {
                  earlyRole = await mainGuild.roles.create({ name: '🌅 Sabah Kuşu', color: '#f1c40f', hoist: false, position: 1, reason: 'Gizli Başarım Sistemi' });
                }
                if (earlyRole && !memberToReward.roles.cache.has(earlyRole.id)) {
                  await memberToReward.roles.add(earlyRole.id).catch(() => { });
                  memberToReward.send('🎉 **Gizli Başarım Kazanıldı: Sabah Kuşu!**\nSabahın erken saatlerinde aktif olduğunuz için `🌅 Sabah Kuşu` rolünü kazandınız!').catch(() => { });
                }
              }
            }
          }
        }
      }

      // Kanal değiştirme veya Sese Gidip Gelme (Sosyal Kelebek)
      if (newState.channelId && oldState.channelId !== newState.channelId) {
        if (guildId === '1367646464804655104') {
          let joinedSet = socialButterflyTracker.get(userId) || new Set();
          joinedSet.add(newState.channelId);
          socialButterflyTracker.set(userId, joinedSet);

          if (joinedSet.size === 5) {
            socialButterflyTracker.delete(userId); // Reset
            const mainGuild = await client.guilds.fetch('1367646464804655104').catch(() => null);
            if (mainGuild) {
              const memberToReward = await mainGuild.members.fetch(userId).catch(() => null);
              if (memberToReward) {
                let butterflyRole = mainGuild.roles.cache.find(r => r.name === '🎭 Sosyal Kelebek');
                if (!butterflyRole) {
                  butterflyRole = await mainGuild.roles.create({ name: '🎭 Sosyal Kelebek', color: '#e84393', hoist: false, position: 1, reason: 'Gizli Başarım Sistemi' });
                }
                if (butterflyRole && !memberToReward.roles.cache.has(butterflyRole.id)) {
                  await memberToReward.roles.add(butterflyRole.id).catch(() => { });
                  memberToReward.send('🎉 **Gizli Başarım Kazanıldı: Sosyal Kelebek!**\nKısa sürede birçok farklı kanala girdiğiniz için `🎭 Sosyal Kelebek` rolünü kazandınız!').catch(() => { });
                }
              }
            }
          }
        }
      }

      if (oldState.channelId && !newState.channelId) {
        // Sesten çıktı
        const { TMT_GUILD_ID } = require("../../config");
        if (guildId === TMT_GUILD_ID) {
          const { logTMTVoiceStateUpdate } = require("../services/tmtLogger");
          logTMTVoiceStateUpdate(oldState, newState);
        }
        const session = voiceSessions.get(userId);
        voiceSessions.delete(userId);

        const minutes = session ? Math.floor((Date.now() - session.joinedAt) / 60000) : 0;

        // Personel ses takibi (Real-time olarak 1 dakikalık interval ile staffSystem.js'te takip edilmektedir, mükerrer olmaması için burası kapatıldı)
        /*
        if (isStaff && minutes > 0) {
          const { addVoiceMinutes } = require("../services/staffSystem");
          await addVoiceMinutes(userId, minutes, client).catch(err => {
            console.warn(`[voiceStateUpdate] addVoiceMinutes error for ${userId}:`, err.message);
          });
        }
        */

        // ── GİZLİ BAŞARIMLAR (Üye / Personel Fark Etmeksizin) ──
        if (guildId === '1367646464804655104' && minutes > 0) {
          try {
            const mainGuild = await client.guilds.fetch('1367646464804655104').catch(() => null);
            if (mainGuild) {
              const memberToReward = await mainGuild.members.fetch(userId).catch(() => null);
              if (memberToReward) {
                // 1. Ses Kurdu Başarımı (2+ Saat)
                if (minutes >= 120) {
                  let voiceRole = mainGuild.roles.cache.find(r => r.name === '🏆 Ses Kurdu');
                  if (!voiceRole) {
                    voiceRole = await mainGuild.roles.create({
                      name: '🏆 Ses Kurdu',
                      color: '#95a5a6', // Gri
                      hoist: false,
                      position: 1, // En altta olması için
                      reason: 'Gizli Başarım Sistemi'
                    });
                  }
                  if (voiceRole && !memberToReward.roles.cache.has(voiceRole.id)) {
                    await memberToReward.roles.add(voiceRole.id).catch(() => { });
                    // Özel Ses Kanalı Yetkisi
                    const specialVc = mainGuild.channels.cache.get('1467291940759277834');
                    if (specialVc) {
                      await specialVc.permissionOverwrites.create(memberToReward.id, { Connect: true, ViewChannel: true });
                    }
                    memberToReward.send('🎉 **Gizli Başarım Kazanıldı: Ses Kurdu!**\nSeste 2 saatten fazla kaldığınız için `🏆 Ses Kurdu` rolünü ve özel ses kanalına giriş yetkisini kazandınız!').catch(() => { });
                  }
                }

                // 2. Gece Baykuşu Başarımı (Gece 00:00 - 06:00 arası 10 dk seste kalma)
                const hour = new Date().getHours();
                if (hour >= 0 && hour <= 6 && minutes >= 10) {
                  let owlRole = mainGuild.roles.cache.find(r => r.name === '🦉 Gece Baykuşu');
                  if (!owlRole) {
                    owlRole = await mainGuild.roles.create({
                      name: '🦉 Gece Baykuşu',
                      color: '#7f8c8d', // Koyu Gri
                      hoist: false,
                      position: 1, // En altta olması için
                      reason: 'Gizli Başarım Sistemi'
                    });
                  }
                  if (owlRole && !memberToReward.roles.cache.has(owlRole.id)) {
                    await memberToReward.roles.add(owlRole.id).catch(() => { });
                    memberToReward.send('🎉 **Gizli Başarım Kazanıldı: Gece Baykuşu!**\nGece geç saatlerde 10 dakikadan fazla seste kaldığınız için `🦉 Gece Baykuşu` rolünü kazandınız!').catch(() => { });
                  }
                }

                // 3. Hayalet Başarımı (Seste 1 saat boyunca Susturulmuş/Muted kalmak)
                if (minutes >= 60 && (oldState.selfMute || oldState.serverMute)) {
                  let ghostRole = mainGuild.roles.cache.find(r => r.name === '👻 Hayalet');
                  if (!ghostRole) {
                    ghostRole = await mainGuild.roles.create({
                      name: '👻 Hayalet',
                      color: '#ecf0f1', // Çok Açık Gri / Beyazımsı
                      hoist: false,
                      position: 1, // En altta olması için
                      reason: 'Gizli Başarım Sistemi'
                    });
                  }
                  if (ghostRole && !memberToReward.roles.cache.has(ghostRole.id)) {
                    await memberToReward.roles.add(ghostRole.id).catch(() => { });
                    // Hayalet basarimi icin durduk yere DM gonderilmez
                  }
                }

                // 4. Vampir Başarımı (Seste 10 Saat = 600 Dk)
                if (minutes >= 600) {
                  let vampireRole = mainGuild.roles.cache.find(r => r.name === '🦇 Vampir');
                  if (!vampireRole) {
                    vampireRole = await mainGuild.roles.create({
                      name: '🦇 Vampir',
                      color: '#8e44ad', // Koyu Mor
                      hoist: false,
                      position: 1,
                      reason: 'Gizli Başarım Sistemi'
                    });
                  }
                  if (vampireRole && !memberToReward.roles.cache.has(vampireRole.id)) {
                    await memberToReward.roles.add(vampireRole.id).catch(() => { });
                    memberToReward.send('🎉 **Gizli Başarım Kazanıldı: Vampir!**\nİnanılmaz! Seste tam 10 saat boyunca kesintisiz durarak `🦇 Vampir` rolünü kazandınız!').catch(() => { });
                  }
                }

                // 5. Yalnız Kurt Başarımı (Seste 3 saat boyunca tek başına/kimsesiz kalma - çıkarken tek kişi olma kontrolü)
                if (minutes >= 180 && oldState.channel && oldState.channel.members.size <= 1) {
                  let wolfRole = mainGuild.roles.cache.find(r => r.name === '🐺 Yalnız Kurt');
                  if (!wolfRole) {
                    wolfRole = await mainGuild.roles.create({
                      name: '🐺 Yalnız Kurt',
                      color: '#34495e', // Koyu Gri/Mavi
                      hoist: false,
                      position: 1,
                      reason: 'Gizli Başarım Sistemi'
                    });
                  }
                  if (wolfRole && !memberToReward.roles.cache.has(wolfRole.id)) {
                    await memberToReward.roles.add(wolfRole.id).catch(() => { });
                    memberToReward.send('🎉 **Gizli Başarım Kazanıldı: Yalnız Kurt!**\nSeste saatlerce tek başınıza kalarak `🐺 Yalnız Kurt` rolünü kazandınız!').catch(() => { });
                  }
                }

                // Uyurgezer Başarımı (Seste 4 saat Mute + Deafen AFK kalma)
                if (minutes >= 240 && (oldState.selfMute || oldState.serverMute) && (oldState.selfDeaf || oldState.serverDeaf)) {
                  let sleepRole = mainGuild.roles.cache.find(r => r.name === '😴 Uyurgezer');
                  if (!sleepRole) {
                    sleepRole = await mainGuild.roles.create({
                      name: '😴 Uyurgezer',
                      color: '#2c3e50', // Gece Mavisi
                      hoist: false,
                      position: 1,
                      reason: 'Gizli Başarım Sistemi'
                    });
                  }
                  if (sleepRole && !memberToReward.roles.cache.has(sleepRole.id)) {
                    await memberToReward.roles.add(sleepRole.id).catch(() => { });
                    memberToReward.send('🎉 **Gizli Başarım Kazanıldı: Uyurgezer!**\nSeste saatlerce hem sağırlaştırılmış hem de susturulmuş şekilde tam bir uyurgezer gibi bekledin ve `😴 Uyurgezer` rolünü kazandın!').catch(() => { });
                  }
                }
              }
            }
          } catch (e) {
            console.error('[voiceStateUpdate] Başarım verme hatası:', e.message);
          }
        }

        // Kurbağa ses XP
        if (guildId === FROG_GUILD_ID) {
          const frogMins = onVoiceLeave(userId);
          if (frogMins > 0) {
            await addVoiceXP(userId, frogMins, client).catch(err => {
              console.warn(`[voiceStateUpdate] addVoiceXP error for ${userId}:`, err.message);
            });
          }
        }
      } else if (oldState.channelId && newState.channelId && oldState.channelId !== newState.channelId) {
        // Kanal değiştirdi
        const { TMT_GUILD_ID } = require("../../config");
        if (guildId === TMT_GUILD_ID) {
          const { logTMTVoiceStateUpdate } = require("../services/tmtLogger");
          logTMTVoiceStateUpdate(oldState, newState);
        }
      }

      // Geçici oda temizleme kontrolü
      if (oldState.channel) {
        try {
          const { checkAndDeleteEmptyChannel } = require("../services/tempVoiceService");
          await checkAndDeleteEmptyChannel(oldState.channel);
        } catch (err) {
          console.error('[voiceStateUpdate] Temp voice cleanup error:', err.message);
        }
      }
    } catch (err) {
      console.error('[voiceStateUpdate] Fatal error:', err.message);
    }
  });



  client.on("typingStart", async (typing) => {
    if (typing.user.bot) return;

    try {
      const Ticket = require('../../models/Ticket');

      // Case A: User is typing in DM with bot
      if (!typing.guild) {
        const activeTicket = await Ticket.findOne({ userId: typing.user.id, status: 'open' });
        if (activeTicket && activeTicket.channelId) {
          const channel = await client.channels.fetch(activeTicket.channelId).catch(() => null);
          if (channel && channel.isTextBased()) {
            await channel.sendTyping().catch(() => { });
          }
        }
      }
      // Case B: In-guild typing events (User typing in private eposta channel, or moderator typing in ticket/reklam channel)
      else {
        const channelName = typing.channel.name;
        if (!channelName) return;

        // User is typing in their private eposta channel
        if (channelName.startsWith('eposta-')) {
          const activeTicket = await Ticket.findOne({ userChannelId: typing.channel.id, status: 'open' });
          if (activeTicket && activeTicket.channelId) {
            const channel = await client.channels.fetch(activeTicket.channelId).catch(() => null);
            if (channel && channel.isTextBased()) {
              await channel.sendTyping().catch(() => { });
            }
          }
        }
        // Moderator/Staff is typing in ticket or reklam channel
        else if (channelName.startsWith('ticket-') || channelName.startsWith('reklam-')) {
          const activeTicket = await Ticket.findOne({ channelId: typing.channel.id, status: 'open' });
          if (activeTicket) {
            // If it's an eposta ticket, forward typing to userChannelId
            if (activeTicket.userChannelId) {
              const uChannel = await client.channels.fetch(activeTicket.userChannelId).catch(() => null);
              if (uChannel && uChannel.isTextBased()) {
                await uChannel.sendTyping().catch(() => { });
              }
            } else {
              // Otherwise forward to DM
              const user = await client.users.fetch(activeTicket.userId).catch(() => null);
              if (user) {
                await user.sendTyping().catch(() => { });
              }
            }
          }
        }
      }
    } catch (err) {
      console.error('[typingStart] Error forwarding typing status:', err.message);
    }
  });

  client.on("messageCreate", async (message) => {
    // ── TMT ticket arşivi: ticket kanalındaki her mesaj (bot mesajları dahil) kaydedilir ──
    if (message.guild && message.guild.id === require("../../config").TMT_GUILD_ID) {
      require('../services/tmtTicketArchive').recordMessage(message).catch(() => { });
    }
    if (message.author.bot) return;

    // ── 2027 Zaman Kapsülü: kanala yazılan her mesaj kalıcı olarak arşivlenir ──
    try { require('../services/timeCapsuleService').archiveIfCapsule(message); } catch (_) { }

    if (message.partial) {
      try {
        await message.fetch();
      } catch (_) {
        return;
      }
    }

    // ── tmt.my.to kodla giriş: DM'deki "TMT-XXXXXX" kodu diğer DM köprülerinden önce yakalanır ──
    if (!message.guild && /^\s*TMT-[A-Z0-9]{6}\s*$/i.test(message.content || '')) {
      try {
        const alt = await require('../../server/services/tmtAltLogin').handleDmCode(message);
        if (alt.handled) {
          await message.reply({ content: alt.reply, allowedMentions: { repliedUser: false } }).catch(() => { });
          return;
        }
      } catch (err) {
        console.warn('[TMTAltLogin] DM kodu işlenemedi:', err.message);
      }
    }

    // ── TMT Honeypot: EN BAŞTA çalışır; diğer işleyiciler mesajı yutmadan yakalanır ──
    try {
      const cfg = require("../../config");
      if (message.guild && message.guild.id === cfg.TMT_GUILD_ID && message.channel?.id === cfg.TMT_HONEYPOT_CHANNEL_ID) {
        await require("../services/tmtHoneypotService").handleHoneypotMessage(message, client);
        return;
      }
    } catch (hpErr) {
      console.error("[Honeypot] Erken kontrol hatası:", hpErr.message);
    }

    // ── TMT e! moderasyon komutları: yalnızca TMT sunucularında, diğer e!/s! işleyicilerinden ÖNCE ──
    try {
      if (message.guild && await require("../services/tmtSystem").handleMessage(message)) return;
    } catch (tmtErr) {
      console.error("[TMT e!] hata:", tmtErr.message);
    }

    // ── TFD → TMT tek seferlik toplu DM duyurusu (!tmtduyuru) ──────────────
    try {
      const { handleTmtAnnouncementCommand } = require('../services/tmtAnnouncementService');
      if (await handleTmtAnnouncementCommand(message)) return;
    } catch (err) {
      console.error('[TMTDuyuru] komut hatası:', err.message);
    }

    // ── Eski TMT sunucusundan yeni sunucuya göç DM'i (!tmtgoc) ──────────────
    try {
      const { handleTmtMigrationDmCommand } = require('../services/tmtMigrationDmService');
      if (await handleTmtMigrationDmCommand(message)) return;
    } catch (err) {
      console.error('[TMTGoc] komut hatası:', err.message);
    }

    // ── TMT transfer ticketi: ilk yazan Transfer Yetkilisi üstlenir ───────────
    try {
      await require('../services/tmtTicketConfig').autoClaimTransferTicket(message);
      await require('../services/tmtTransferFlowService').noteStaffMessage(message);
    } catch (err) {
      console.error('[TMT Ticket] otomatik üstlenme hatası:', err.message);
    }

    // ── TMT genel sohbet: selamlara karşılık ver ─────────────────────────────
    try {
      await require('../services/tmtGreetingService').handleTmtGreeting(message);
    } catch (err) {
      console.error('[TMTSelam] hata:', err.message);
    }

    // ── Gizli Easter Egg (Eko / Ege İzmirli Mesajı) ──────────────────────────
    try {
      const { handleEasterEggMessage } = require('../services/secretEasterEggService');
      const eggHandled = await handleEasterEggMessage(message);
      if (eggHandled) return;
    } catch (_) {}

    // ── Günlük Sunucu Analizi (RobloxLand & EkoYıldız Mesaj & Aktiflik Takibi) ──
    try {
      if (message.guild?.id) {
        const { recordMessage } = require('../services/serverDailyAnalyticsService');
        recordMessage(message.guild.id, message.channel.id, message.author.id);
      }
    } catch (_) {}

    // ── Ban İtiraz DM Köprüsü: Kullanıcı DM → İtiraz Kanalı ──────────────
    try {
      const handled = await handleAppealDmBridge(message, client);
      if (handled) return;
    } catch (_) {}

    // ── Ban İtiraz Kanal Köprüsü: Mod "-dm userId mesaj" → Kullanıcı DM ──
    try {
      const handled = await handleAppealChannelBridge(message, client);
      if (handled) return;
    } catch (_) {}

    // ── İtiraf Anonim Köprü (Ghost Bridge Relay): DM Mesajlarını Yönlendir ──
    try {
      const { handleDirectMessageRelay } = require('../services/confessionService');
      const handled = await handleDirectMessageRelay(message);
      if (handled) return;
    } catch (confRelayErr) {
      console.error('[ConfessionRelay Error]:', confRelayErr.message);
    }

    // ── RobloxLand İstek & Öneri Kanalı (1538469516953001994) Otomatik Tik/Çarpı & Yönetici DM ──
    try {
      const { handleSuggestionMessage } = require('../services/robloxLandSuggestionService');
      const sugHandled = await handleSuggestionMessage(message, client);
      if (sugHandled) return;
    } catch (sugErr) {
      console.error('[SuggestionMessage Error]:', sugErr.message);
    }

    // ── RobloxLand 3-Kademeli AutoMod Küfür & Güvenlik Kalkanı ───────────────
    try {
      const { handleRobloxLandAutoMod } = require('../services/robloxLandAutoModService');
      const autoModHandled = await handleRobloxLandAutoMod(message, client);
      if (autoModHandled) return;
    } catch (autoModErr) {
      console.error('[RobloxLandAutoMod Error]:', autoModErr.message);
    }

    const content = (message.content || "").trim();
    const lowerContent = content.toLowerCase();

    // ── RobloxLand günlük mesaj serisi ────────────────────────────────────
    try {
      const { handleStreakCommand } = require("../services/robloxLandAchievementService");
      if (await handleStreakCommand(message)) return;
    } catch (streakErr) {
      console.error("[RobloxLand Streak Command Error]:", streakErr.message);
    }

    // ── EkoYıldız Port Edilen Komutlar (e! / ! / Bot Mention) ──────────────
    try {
      const { handleGuildMessage } = require('../ekoyildiz/commands');
      const handled = await handleGuildMessage(message, client);
      if (handled) return;
    } catch (cmdErr) {
      console.error('[EkoYildiz Command Handler Error]:', cmdErr.message);
    }

    // ── Sunucu İnceleme ve Düzenleme Komutları (!tumkategoriler, !tumroller, !tumkanallar, !tumkanalaciklamalari vb.) ──
    try {
      const { handleGuildInspectionMessage } = require('../services/guildInspectionCommands');
      const handled = await handleGuildInspectionMessage(message);
      if (handled) return;
    } catch (inspErr) {
      console.error('[Guild Inspection Command Error]:', inspErr.message);
    }

    // ── RobloxLand Kurulum & Güncelleme Komutu (!robloxlandguncelleme / !robloxlandkur / !robloxland-guncelle) ──
    if (
      message.guild &&
      (
        lowerContent === "!robloxlandguncelleme" ||
        lowerContent === "!robloxland-guncelleme" ||
        lowerContent === "!robloxlandguncelle" ||
        lowerContent === "!robloxland-guncelle" ||
        lowerContent === "!robloxlandyenile" ||
        lowerContent === "!robloxlandkur" ||
        lowerContent === "!robloxland-setup" ||
        lowerContent === "!robloxlandkurulum" ||
        lowerContent === "!robloxdevskur" ||
        lowerContent === "!robloxlandsss" ||
        lowerContent === "!sss" ||
        lowerContent === "!faq"
      ) &&
      (message.member?.permissions?.has(PermissionFlagsBits.Administrator) || message.author.id === "1031620522406072350" || message.author.id === message.guild.ownerId)
    ) {
      try {
        const { deployRobloxDevsSetup } = require("../services/robloxDevsSetupService");
        const statusMsg = await message.reply("⏳ **RobloxLand 15 Bölümlük SSS ve tüm paneller düzenlenerek güncelleniyor...**");
        const res = await deployRobloxDevsSetup(client, true);
        if (res.success) {
          return statusMsg.edit(`✅ **RobloxLand panelleri ve 15 Bölümlük SSS başarıyla güncellendi (edit)!**\n📋 Güncellenen Paneller: ${res.results.join(", ")}`);
        } else {
          return statusMsg.edit(`❌ Güncelleme sırasında hata: ${res.message}`);
        }
      } catch (rdCmdErr) {
        return message.reply(`❌ Güncelleme hatası: ${rdCmdErr.message}`);
      }
    }

    // ── RobloxLand Seviye Sistemi (Mesaj XP) ──────────────────────────────
    try {
      const { handleMessageXp } = require("../services/robloxLandLevelService");
      handleMessageXp(message).catch(() => {});
    } catch (_) {}

    // ── RobloxLand 65 Seviye Rolü Kurulum Komutu (!rolünüstüneyeniroller / !rolunustuneyeniroller) ──
    if (
      lowerContent.startsWith("!rolünüstüneyeniroller") ||
      lowerContent.startsWith("!rolunustuneyeniroller") ||
      lowerContent.startsWith("!rolünüstüneroller") ||
      lowerContent.startsWith("!rolunustuneroller") ||
      lowerContent.startsWith(".rolünüstüneyeniroller") ||
      lowerContent.startsWith(".rolunustuneyeniroller")
    ) {
      try {
        const { handleRolunUstuneYeniRoller } = require("../services/robloxLandLevelService");
        return await handleRolunUstuneYeniRoller(message, message.content.split("\n"));
      } catch (lvlErr) {
        return message.reply(`❌ Seviye rolleri oluşturulurken hata: ${lvlErr.message}`);
      }
    }

    // ── RobloxLand Seviye Rollerini Ayrı Göster & Sırala Komutu (!ekoasrtaerkltaerkk) ──
    if (
      lowerContent.startsWith("!ekoasrtaerkltaerkk") ||
      lowerContent.startsWith("!ekosirala") ||
      lowerContent.startsWith("!seviyerolleriniduzenle") ||
      lowerContent.startsWith("!seviyerollerisirala") ||
      lowerContent.startsWith(".ekoasrtaerkltaerkk")
    ) {
      try {
        const { reorderAndHoistLevelRoles } = require("../services/robloxLandLevelService");
        const statusMsg = await message.reply("⏳ **65 Seviye Rolü 'Çevrimiçi üyelerden ayrı göster' (Hoist) yapılıyor ve taban rolün üstüne sıralanıyor...**");
        const ok = await reorderAndHoistLevelRoles(message.guild);
        if (ok) {
          return statusMsg.edit("✅ **Tüm 65 seviye rolü başarıyla 'Çevrimiçi üyelerden ayrı göster' yapıldı ve taban rolün (`👤 Dev`) hemen üzerine hiyerarşik sırayla dizildi!**");
        } else {
          return statusMsg.edit("❌ Seviye rolleri sıralanırken hata oluştu veya seviye rolleri bulunamadı.");
        }
      } catch (err) {
        return message.reply(`❌ Hata: ${err.message}`);
      }
    }

    // ── RobloxLand Sipariş Sorgulama Komutu (!sipariş <kod> / !siparis <kod>) ──
    if (lowerContent.startsWith("!sipariş") || lowerContent.startsWith("!siparis") || lowerContent.startsWith(".siparis") || lowerContent.startsWith("/sipariş") || lowerContent.startsWith("/siparis")) {
      const args = content.trim().split(/\s+/).slice(1);
      const code = args[0]?.trim();
      const DataStore = require("../services/robloxLandDataStore");

      if (!code) {
        return message.reply("ℹ️ Lütfen sorgulamak istediğiniz sipariş numarasını giriniz: `!sipariş RBLX-00482`");
      }

      const found = DataStore.findTicketByNumber(code);
      if (!found) {
        return message.reply(`❌ **${code}** numaralı aktif bir sipariş kaydı bulunamadı.`);
      }

      const stepText = ["🟢 Sipariş Oluşturuldu", "💳 Ödeme Alındı", "🛠️ Yapım Aşamasında", "🔍 Kontrol Bekliyor", "🎉 Teslim Edildi"][found.orderStep || 0];

      return message.reply(
        `📦 **SİPARİŞ BİLGİSİ (#${found.ticketId})**\n\n` +
        `• **Müşteri:** <@${found.ownerId}>\n` +
        `• **Ürün:** \`${found.productName || "Özel Sipariş"}\`\n` +
        `• **Durum / Aşama:** ${stepText}\n` +
        `• **İlgilenen Yetkili:** ${found.claimedBy ? `<@${found.claimedBy}>` : "Sıraya Alındı"}\n` +
        `• **Oluşturulma:** <t:${Math.floor(new Date(found.openedAt || Date.now()).getTime() / 1000)}:R>`
      );
    }

    // ── RobloxLand Profil Komutu (!profil / .profil / !seviye / !rank / !level) ──
    if (
      lowerContent.startsWith("!profil") ||
      lowerContent.startsWith(".profil") ||
      lowerContent.startsWith("!profile") ||
      ((message.guild?.id === "1537407325290237973") && (
        lowerContent.startsWith("!seviye") ||
        lowerContent.startsWith(".seviye") ||
        lowerContent.startsWith("!rank") ||
        lowerContent.startsWith(".rank") ||
        lowerContent.startsWith("!level") ||
        lowerContent.startsWith(".level")
      ))
    ) {
      const { buildUserProfileCard } = require("../services/robloxLandLevelService");
      const targetUser = message.mentions.users.first() || message.author;
      const targetMember = message.guild.members.cache.get(targetUser.id) || await message.guild.members.fetch(targetUser.id).catch(() => null);
      const card = buildUserProfileCard(targetUser, targetMember);
      return message.reply(card);
    }

    // ── Roblox TMTCOOKIE Gruptan Çekme Komutu (!gruptancek) ─────────────────
    if (lowerContent.startsWith("!gruptancek") || lowerContent.startsWith(".gruptancek") || lowerContent.startsWith("-gruptancek")) {
      try {
        const { handleGruptanCekCommand } = require("../services/robloxGroupDemoteService");
        const args = content.trim().split(/\s+/).slice(1);
        await handleGruptanCekCommand(message, args);
        return;
      } catch (gruptancekErr) {
        console.error("[!gruptancek komut hatası]:", gruptancekErr.message);
      }
    }

    // ── Moderatör 2 Günlük DM Kontrolü Ekleme / Açma (.modcheck <user_id> / .modcheck-ac <user_id>) ──
    if (lowerContent.startsWith(".modcheck ") || lowerContent.startsWith("!modcheck ") || lowerContent.startsWith(".modcheck-ac") || lowerContent.startsWith("!modcheck-ac") || lowerContent.startsWith(".modcheckac")) {
      const args = content.trim().split(/\s+/).slice(1);
      const targetId = args[0]?.trim();
      const isAdmin = message.member?.permissions?.has("Administrator") || message.author.id === "1031620522406072350";

      if (!isAdmin) {
        return message.reply("❌ Bu komutu sadece **yöneticiler** kullanabilir.");
      }
      if (!targetId) {
        return message.reply("❌ Lütfen aktifleştirmek istediğiniz moderatörün Discord User ID'sini giriniz. Örnek: `.modcheck 1031620522406072350`");
      }

      try {
        const { reopenModCheck } = require("../services/modCheckService");
        await reopenModCheck(client, message.author, targetId);
        return message.reply(`✅ <@${targetId}> (\`${targetId}\`) moderatörü 2 günlük DM ipucu ve kontrol sistemine eklendi/aktif edildi ve ilk DM ipucu gönderildi!`);
      } catch (err) {
        return message.reply(`❌ İşlem sırasında hata oluştu: ${err.message}`);
      }
    }

    if (lowerContent === ".modcheck-test" && (message.author.id === "1031620522406072350" || message.member?.permissions?.has("Administrator"))) {
      try {
        const { runModCheckCycle } = require("../services/modCheckService");
        await message.reply("⏳ 2 Günlük Moderatör DM ipucu & kontrol döngüsü manuel olarak çalıştırılıyor...");
        await runModCheckCycle(client);
        return message.channel.send("✅ Kontrol döngüsü tamamlandı!");
      } catch (err) {
        return message.reply(`❌ Test çalıştırma hatası: ${err.message}`);
      }
    }

    // ── Otomatik Gizli Arşiv Komutu (!arsiv / !arşiv / .arsiv / -arsiv) ──────────────────────────
    if (
      message.guild &&
      (
        lowerContent === "!arsiv" || lowerContent === "!arşiv" ||
        lowerContent.startsWith("!arsiv ") || lowerContent.startsWith("!arşiv ") ||
        lowerContent.startsWith("!arsiv\n") || lowerContent.startsWith("!arşiv\n") ||
        lowerContent === "-arşiv" || lowerContent === "-arsiv" ||
        lowerContent.startsWith("-arşiv ") || lowerContent.startsWith("-arsiv ") ||
        lowerContent === ".arşiv" || lowerContent === ".arsiv" ||
        lowerContent.startsWith(".arşiv ") || lowerContent.startsWith(".arsiv ")
      )
    ) {
      try {
        const { handleArsivCommand } = require("../services/archiveService");
        await handleArsivCommand(message);
        return;
      } catch (archErr) {
        console.error("[!arsiv komut hatası]:", archErr.message);
      }
    }

    // ── Ses Paneli Gönderme Komutu (-sespanel / .sespanel / !sespanel) ──────
    // ── TMT Kişi Raporu: ".rapor <roblox adı | roblox ID | @kişi>" (yalnızca TMT yetkilileri) ──
    if (message.guild && /^[.!]rapor(\s|$)/i.test(content) && require("../services/tmtTicketConfig").isTmtGuildId(message.guild.id)) {
      const { PermissionFlagsBits: P } = require("discord.js");
      const gw = require("../services/robloxApprovalGateway");
      const allowed = message.member?.permissions?.has(P.ManageRoles) || message.member?.permissions?.has(P.Administrator)
        || (gw.APPROVER_USER_IDS || []).includes(message.author.id) || (gw.NO_APPROVAL_USER_IDS || []).includes(message.author.id);
      if (!allowed) {
        await message.reply({ content: "❌ Kişi raporunu yalnızca TMT yetkilileri alabilir.", allowedMentions: { repliedUser: false } }).catch(() => { });
        return;
      }
      const arg = content.replace(/^[.!]rapor\s*/i, "").trim();
      const mentioned = message.mentions.users.first();
      const opts = mentioned ? { discordId: mentioned.id } : /^\d{17,22}$/.test(arg) ? { discordId: arg } : arg ? { roblox: arg } : null;
      if (!opts) {
        await message.reply({ content: "Kullanım: `.rapor <roblox adı>` · `.rapor <roblox ID>` · `.rapor @kişi`", allowedMentions: { repliedUser: false } }).catch(() => { });
        return;
      }
      const wait = await message.reply({ content: "📊 Kişi raporu hazırlanıyor (gruplar, formlar, mesajlar, EkoAI)...", allowedMentions: { repliedUser: false } }).catch(() => null);
      try {
        const report = await require("../services/tmtUserReport").buildReport(client, opts);
        if (!report) {
          await (wait ? wait.edit({ content: "❌ Bu kişi bulunamadı. Roblox adını, Roblox ID'sini ya da Discord etiketini kontrol et." }) : null)?.catch?.(() => { });
          return;
        }
        const r = report.data.risk;
        const payload = {
          content: `📊 **Kişi raporu** · ${r.verdict} (${r.score}/100)${r.ageFlag ? " · ⚠ 13 yaş altı olabilir" : ""}`,
          files: [report.attachment],
        };
        if (wait) await wait.edit(payload).catch(() => message.channel.send(payload).catch(() => { }));
        else await message.channel.send(payload).catch(() => { });
      } catch (err) {
        console.error("[TMTRapor] hata:", err.message);
        await wait?.edit({ content: "❌ Rapor oluşturulamadı, biraz sonra tekrar dene." }).catch(() => { });
      }
      return;
    }

    if (message.guild && (lowerContent === "-sespanel" || lowerContent === ".sespanel" || lowerContent === "!sespanel" || lowerContent.startsWith("-sespanel ") || lowerContent.startsWith(".sespanel ") || lowerContent.startsWith("!sespanel "))) {
      try {
        const { ensureVoicePanelForGuild } = require("../services/voicePanelMessage");
        await ensureVoicePanelForGuild(client, message.guild.id, message.channel.id);
        await message.reply({ content: "✅ **Ses sistemi paneli bu kanala başarıyla kuruldu/güncellendi.**" }).catch(() => {});
        return;
      } catch (voicePanelCmdErr) {
        console.error("[-sespanel komut hatası]:", voicePanelCmdErr.message);
      }
    }

    // ── Eko Hook Webhook Hakkında Komutu (-ekohook / -webhook) ─────────────
    if (message.guild && (lowerContent.startsWith("-ekohook") || lowerContent.startsWith("-webhook") || lowerContent.startsWith("-hakkinda"))) {
      try {
        const { sendEkoHookAbout } = require("../services/ekoHookService");
        const forceNew = lowerContent.includes("yeni") || lowerContent.includes("new");
        const ok = await sendEkoHookAbout(message.client, message.channel.id, { forceNew });
        if (ok) {
          await message.reply({ content: "✅ **Eko Hook Webhook duyurusu güncellendi/düzenlendi!**" }).catch(() => {});
        } else {
          await message.reply({ content: "❌ Webhook gönderilirken/güncellenirken hata oluştu." }).catch(() => {});
        }
        return;
      } catch (hookErr) {
        console.error("[-ekohook komut hatası]:", hookErr.message);
      }
    }

    // ── EkoYıldız Kurallar Komutu (-kurallar / -kural) ─────────────────────
    if (message.guild && (lowerContent.startsWith("-kurallar") || lowerContent.startsWith("-kural"))) {
      try {
        const { sendEkoYildizRules } = require("../services/rulesService");
        const forceNew = lowerContent.includes("yeni") || lowerContent.includes("new");
        const ok = await sendEkoYildizRules(message.client, message.channel.id, { forceNew });
        if (ok) {
          await message.reply({ content: "✅ **EkoYıldız Kuralları V2 formatında başarıyla güncellendi/gönderildi!**" }).catch(() => {});
        } else {
          await message.reply({ content: "❌ Kurallar gönderilirken/güncellenirken hata oluştu." }).catch(() => {});
        }
        return;
      } catch (rulesErr) {
        console.error("[-kurallar komut hatası]:", rulesErr.message);
      }
    }

    // ── İtiraf Paneli Yenileme Komutu (-itiraf-panel / .itiraf-panel / !itiraf-panel) ──
    if (message.guild && (lowerContent.startsWith("-itiraf-panel") || lowerContent.startsWith(".itiraf-panel") || lowerContent.startsWith("!itiraf-panel") || lowerContent.startsWith("e!itiraf-panel"))) {
      try {
        const isAdmin = message.member?.permissions?.has("Administrator") || message.author.id === "1031620522406072350";
        if (!isAdmin) {
          return message.reply("❌ Bu komutu yalnızca **yöneticiler** kullanabilir.");
        }
        const { ensureConfessionPanel } = require("../services/confessionService");
        await ensureConfessionPanel(message.client);
        await message.reply({ content: "✅ **İtiraf oluşturma paneli (Components V2, accent colorsuz) başarıyla güncellendi/gönderildi!**" }).catch(() => {});
        return;
      } catch (panelErr) {
        console.error("[-itiraf-panel komut hatası]:", panelErr.message);
      }
    }

    // ── Sahte / Seed İtiraf Simülasyonu Tetikleme (-itiraf-seed / .itiraf-seed / !itiraf-seed) ──
    if (message.guild && (lowerContent.startsWith("-itiraf-seed") || lowerContent.startsWith(".itiraf-seed") || lowerContent.startsWith("!itiraf-seed") || lowerContent.startsWith("e!itiraf-seed"))) {
      try {
        const isAdmin = message.member?.permissions?.has("Administrator") || message.author.id === "1031620522406072350";
        if (!isAdmin) {
          return message.reply("❌ Bu komutu yalnızca **yöneticiler** kullanabilir.");
        }
        const { triggerSeedActivity } = require("../services/confessionService");
        const seedId = await triggerSeedActivity(message.client);
        if (seedId) {
          await message.reply({ content: `✅ **Aktivite Simülasyon İtirafı (#${seedId}) paylaşıldı!**\n⏳ 2-5 dk sonra organik tepkiler, 5-10 dk sonra thread altına sahte anonim yorumlar gelecektir.` }).catch(() => {});
        } else {
          await message.reply({ content: "❌ Seed aktivitesi tetiklenirken bir hata oluştu." }).catch(() => {});
        }
        return;
      } catch (seedErr) {
        console.error("[-itiraf-seed komut hatası]:", seedErr.message);
      }
    }

    // ── EkoYıldız Destekçiler Komutu (-destekci / -destekçi / -supporters) ──
    if (message.guild && (lowerContent.startsWith('-destekci') || lowerContent.startsWith('-destekçi') || lowerContent.startsWith('-supporters'))) {
      try {
        const { sendSupportersMessage } = require('../services/supportersService');
        const forceNew = lowerContent.includes('yeni') || lowerContent.includes('new');
        const ok = await sendSupportersMessage(message.client, undefined, { forceNew });
        if (ok) {
          await message.reply({ content: '✅ **Destekçiler mesajı V2 formatında başarıyla güncellendi/gönderildi!**' }).catch(() => {});
        } else {
          await message.reply({ content: '❌ Destekçiler mesajı gönderilirken hata oluştu.' }).catch(() => {});
        }
        return;
      } catch (suppErr) {
        console.error('[-destekci komut hatası]:', suppErr.message);
      }
    }

    // ── EkoYıldız Teşekkürler Komutu (-tesekkur / -teşekkür / -thanks) ─────────────────────
    if (message.guild && (lowerContent.startsWith('-tesekkur') || lowerContent.startsWith('-teşekkür') || lowerContent.startsWith('-thanks'))) {
      try {
        const { sendThanksMessage } = require('../services/thanksService');
        const forceNew = lowerContent.includes('yeni') || lowerContent.includes('new');
        const ok = await sendThanksMessage(message.client, undefined, { forceNew });
        if (ok) {
          await message.reply({ content: '✅ **Teşekkürler mesajı V2 formatında başarıyla güncellendi/gönderildi!**' }).catch(() => {});
        } else {
          await message.reply({ content: '❌ Teşekkürler mesajı gönderilirken hata oluştu.' }).catch(() => {});
        }
        return;
      } catch (thanksErr) {
        console.error('[-tesekkur komut hatası]:', thanksErr.message);
      }
    }

    // ── Seviye Yetkileri Komutu (-yetkiler / -perks / .yetkiler / !yetkiler) ──
    if (message.guild && (lowerContent.startsWith('-yetkiler') || lowerContent.startsWith('-perks') || lowerContent.startsWith('.yetkiler') || lowerContent.startsWith('!yetkiler') || lowerContent.startsWith('e!yetkiler'))) {
      try {
        const { FROG_ROLES, FROG_PERKS } = require('../services/frogLevel');
        const lines = FROG_ROLES.map(r => {
          const perk = FROG_PERKS[r.level];
          const perkList = perk?.perks ? perk.perks.map(p => `  └ ${p}`).join('\n') : '  └ Temel izinler';
          return `**[Lv.${r.level}] ${r.name}**\n${perkList}`;
        });

        const { EmbedBuilder } = require('discord.js');
        const embed = new EmbedBuilder()
          .setColor(0x4ade80)
          .setTitle('🐸 EkoYıldız Seviye & Sohbet Yetkileri Ağacı')
          .setDescription(
            'Sohbette mesaj yazıp ses odalarında vakit geçirdikçe XP kazanır, seviye atlar ve **ufak ufak yeni yetkilerin** kilidini açarsınız!\n\n' +
            lines.slice(0, 9).join('\n\n')
          )
          .setFooter({ text: 'Sayfa 1/2 • Seviye 0 - 8 Yetkileri' });

        const embed2 = new EmbedBuilder()
          .setColor(0xe67e22)
          .setTitle('🦖 EkoYıldız Seviye & Sohbet Yetkileri Ağacı (2. Sezon & İleri Kademeler)')
          .setDescription(lines.slice(9).join('\n\n'))
          .setFooter({ text: 'Sayfa 2/2 • Seviye 9 - 16 Yetkileri' });

        await message.reply({ embeds: [embed, embed2] }).catch(() => {});
        return;
      } catch (perksErr) {
        console.error('[-yetkiler komut hatası]:', perksErr.message);
      }
    }

    // ── Seviye & Profil Komutu (-seviye / -level / .seviye / !seviye) ──
    if (message.guild && (lowerContent.startsWith('-seviye') || lowerContent.startsWith('-level') || lowerContent.startsWith('.seviye') || lowerContent.startsWith('!seviye') || lowerContent.startsWith('e!seviye'))) {
      try {
        const target = message.mentions.users.first() || message.author;
        const { getFrogProfile } = require('../services/frogLevel');
        const profile = await getFrogProfile(target.id, message.client);

        if (!profile) {
          return message.reply(`❌ **${target.username}** henüz hiç XP kazanmamış. Sunucuda mesaj yazmaya veya seste kalmaya başlasın!`);
        }

        const isSeason2 = profile.level >= 12;
        const member = await message.guild.members.fetch(target.id).catch(() => null);
        const isBooster = member && member.premiumSince;

        let boosterText = isBooster ? '\n⚡ **Server Booster** (2x XP Aktif!)' : '';
        let legendText = profile.level === 16 ? '\n👑 **Sentara Efsanesi** (Maksimum Seviye!)' : '';

        let embedColor = isSeason2 ? 0xe67e22 : 0x4ade80;
        if (profile.profileColor) {
          const hex = profile.profileColor.replace('#', '');
          const parsed = parseInt(hex, 16);
          if (!isNaN(parsed)) embedColor = parsed;
        }

        const description = `**${profile.currentRole?.name || 'Yavru Kurbağa'}**${boosterText}${legendText}\n\n` +
          `XP: **${profile.currentXP.toLocaleString()}** / **${profile.neededXP > 0 ? profile.neededXP.toLocaleString() : 'MAX'}**\n` +
          `\`${profile.bar}\` ${profile.neededXP > 0 ? Math.floor((profile.currentXP / profile.neededXP) * 100) : 100}%\n\n` +
          (profile.profileBio ? `*${profile.profileBio}*\n` : '');

        const currentPerksText = profile.currentPerks?.perks?.length
          ? profile.currentPerks.perks.map(p => `• ${p}`).join('\n')
          : 'Temel üye yetkileri';

        const nextPerksText = profile.nextPerks?.perks?.length
          ? profile.nextPerks.perks.map(p => `• ${p}`).join('\n')
          : '👑 Maksimum kademe yetkilerine ulaşıldı!';

        const { EmbedBuilder } = require('discord.js');
        const embed = new EmbedBuilder()
          .setColor(embedColor)
          .setTitle(isSeason2 ? `🦖 ${target.username} — Dinazor Sezonu (2. Sezon)` : `🐸 ${target.username} — Kurbağa Seviyesi`)
          .setThumbnail(target.displayAvatarURL({ dynamic: true }))
          .setDescription(description)
          .addFields(
            { name: '📊 Seviye', value: isSeason2 ? `${profile.level - 11}/5 (Toplam: ${profile.level}/16)` : `${profile.level}/11 (Toplam: ${profile.level}/16)`, inline: true },
            { name: '✨ Toplam XP', value: profile.xp.toLocaleString(), inline: true },
            { name: '📝 Mesaj', value: (profile.totalMessages || 0).toLocaleString(), inline: true },
            { name: '🎤 Ses (dk)', value: (profile.totalVoiceMinutes || 0).toLocaleString(), inline: true },
            { name: '⬆️ Sonraki rol', value: profile.nextRole?.name || '🏆 MAX SEVİYE', inline: true },
            { name: '🔓 Kazanılan Yetkiler & Ayrıcalıklar', value: currentPerksText, inline: false },
            { name: '🚀 Sonraki Seviyede Açılacak Yetkiler', value: nextPerksText, inline: false }
          )
          .setFooter({ text: isSeason2 ? 'Eko Yıldız • Dinazor Sezonu 🦖' : 'Eko Yıldız • Kurbağa Sistemi 🐸' })
          .setTimestamp();

        await message.reply({ embeds: [embed] }).catch(() => {});
        return;
      } catch (lvlErr) {
        console.error('[-seviye komut hatası]:', lvlErr.message);
      }
    }

    // ── Özel Profil Rengi Komutu (-profilrenk #HEX) (Level 10+) ──
    if (message.guild && (lowerContent.startsWith('-profilrenk') || lowerContent.startsWith('.profilrenk') || lowerContent.startsWith('!profilrenk'))) {
      try {
        const FrogLevel = require('../../models/FrogLevel');
        const p = await FrogLevel.findOne({ userId: message.author.id });
        if (!p || p.level < 10) {
          return message.reply('❌ Özel profil rengi belirleyebilmek için en az **Seviye 10 (😇 İyi Dinazor)** olmalısınız!');
        }

        const args = message.content.split(/\s+/);
        const hex = args[1]?.trim();
        if (!hex || !/^#?([0-9A-Fa-f]{6})$/.test(hex)) {
          return message.reply('❌ Geçerli bir HEX renk kodu girmelisiniz! Örnek: `-profilrenk #FF5733` veya `-profilrenk #2ECC71`');
        }

        const formattedHex = hex.startsWith('#') ? hex : `#${hex}`;
        p.profileColor = formattedHex;
        await p.save();

        return message.reply(`✅ Profil renginiz başarıyla **${formattedHex}** olarak güncellendi!`);
      } catch (colorErr) {
        console.error('[-profilrenk komut hatası]:', colorErr.message);
      }
    }

    // ── Özel Profil Biyografisi Komutu (-profilbio <metin>) (Level 10+) ──
    if (message.guild && (lowerContent.startsWith('-profilbio') || lowerContent.startsWith('.profilbio') || lowerContent.startsWith('!profilbio'))) {
      try {
        const FrogLevel = require('../../models/FrogLevel');
        const p = await FrogLevel.findOne({ userId: message.author.id });
        if (!p || p.level < 10) {
          return message.reply('❌ Özel profil biyografisi yazabilmek için en az **Seviye 10 (😇 İyi Dinazor)** olmalısınız!');
        }

        const bio = message.content.substring(message.content.indexOf(' ')).trim();
        if (!bio || bio.length > 120) {
          return message.reply('❌ Biyografi 1 ile 120 karakter arasında olmalıdır! Örnek: `-profilbio EkoYıldız kıdemli üyesi.`');
        }

        p.profileBio = bio;
        await p.save();

        return message.reply(`✅ Profil biyografiniz başarıyla güncellendi:\n> *${bio}*`);
      } catch (bioErr) {
        console.error('[-profilbio komut hatası]:', bioErr.message);
      }
    }

    const accidentalGreetingPattern = /yanlış(?:lıkla|lıkla)|uwu|oops|ne yazık ki|yanlışlıkla bu mesajı/;
    const greetingKeywords = /iyi geceler|iyi akşamlar|iyi günler|günaydın|akşamlar|geceler|hayırlı işler/;

    if (content.length > 10 && accidentalGreetingPattern.test(lowerContent) && greetingKeywords.test(lowerContent)) {
      try {
        const { chatWithAI } = require("../services/aiService");
        const hour = new Date().getHours();
        let timeGreeting = "Merhaba";
        if (hour >= 6 && hour < 12) timeGreeting = "Günaydın";
        else if (hour >= 12 && hour < 18) timeGreeting = "İyi akşamlar";
        else timeGreeting = "İyi geceler";

        const systemPrompt = `Sen Türkçe yazan nazik bir Discord yardım asistanısın. Kullanıcının yanlışlıkla gönderdiği mesajı, günün saatine uygun, kısa ve kibar bir selamlamaya çevir. Mesajı düzeltilmiş şekilde yaz.`;
        const aiReply = await chatWithAI(
          `Kullanıcı şöyle bir mesaj gönderdi: "${content}". Bu mesaj yanlışlıkla gönderilmiş olabilir. Günün saatine göre uygun bir Türkçe selamlamaya çevir. Örnek olarak: "${timeGreeting}! Mesajınız yanlışlıkla gitmiş olabilir, sorun yok. :)"`,
          systemPrompt,
          "ticket",
          { max_tokens: 80, temperature: 0.6 }
        );

        if (aiReply) {
          await message.reply({ content: `<@${message.author.id}> ${aiReply}` }).catch(() => { });
        }
      } catch (err) {
        console.error("[messageCreate] accidental greeting auto-fix error:", err.message);
      }
    }

    // ── Moderatör Okulu Eğitim İstekleri ─────────────────────────────────────
    if (message.guild && !message.author.bot) {
      try {
        const { handleEgitimIstekMessage } = require("../services/moderatorSchool");
        await handleEgitimIstekMessage(message, client);
      } catch (err) {
        console.error("[messageCreate] handleEgitimIstekMessage error:", err.message);
      }
    }

    // ── Soruşturma Sistemi Kanal Mesajı Senkronizasyonu ───────────────────────
    if (message.guild && !message.author.bot) {
      try {
        const Investigation = require("../../models/Investigation");
        const activeInvest = await Investigation.findOne({
          channelId: message.channel.id,
          status: 'ongoing',
          syncEnabled: true
        });
        if (activeInvest) {
          const { handleMessageSync } = require("../services/investigationService");
          await handleMessageSync(message);
        }

        const { handleWarningMessageSync } = require("../services/officialWarningService");
        await handleWarningMessageSync(client, message);

      } catch (err) {
        console.error("[messageCreate] Investigation channel sync error:", err.message);
      }
    }

    // ── Mahkeme & Kamu Hizmeti / Hapishane Görevi Mesaj Sayacı ───────────────
    if (message.guild && !message.author.bot) {
      try {
        const { handleCourtMessageCount } = require("../services/courtService");
        await handleCourtMessageCount(message);
      } catch (err) {
        console.error("[messageCreate] Court task message count error:", err.message);
      }
    }

    // ── Ses Sıra Sistemi Chat Yanıtlayıcı ("bende sıra", "sesimi aç" vb.) ───
    if (message.guild && !message.author.bot) {
      try {
        const { handleVoiceQueueChatMessage } = require("../services/voiceQueueService");
        await handleVoiceQueueChatMessage(message);
      } catch (err) {
        console.error("[messageCreate] Voice queue chat trigger error:", err.message);
      }
    }

    // Whistleblower Thread-to-DM tüneli
    if (message.guild && !message.author.bot && message.channel.isThread()) {
      try {
        const AnonymousReport = require('../../models/AnonymousReport');
        const report = await AnonymousReport.findOne({ threadId: message.channel.id });
        if (report) {
          const targetUser = await client.users.fetch(report.realUserId).catch(() => null);
          if (targetUser) {
            const { EmbedBuilder } = require('discord.js');
            const embed = new EmbedBuilder()
              .setColor(0xe67e22)
              .setAuthor({ name: '🤫 Üst Yönetim Cevabı (İhbar Hattı)' })
              .setDescription(message.content || '*[Sadece Görsel/Dosya Ekli]*')
              .setFooter({ text: `Dosya: #${report.reportId} | Yanıtlamak için buraya yazabilirsiniz.` })
              .setTimestamp();

            const files = Array.from(message.attachments.values()).map(a => a.url);
            await targetUser.send({ embeds: [embed], files }).catch(() => { });
            await message.react('✉️').catch(() => { });
          }
        }
      } catch (tunnelErr) {
        console.error('[messageCreate] Whistleblower Thread-to-DM forward error:', tunnelErr.message);
      }
    }

    // EKOai Destek Bileti Asistanı (Kanal içi mesajlar)
    try {
      const { handleTicketChannelMessage } = require("../services/ekoAITicketService");
      await handleTicketChannelMessage(message, client);
    } catch (ekoErr) {
      console.error("[messageCreate] EKOai ticket handler error:", ekoErr.message);
    }

    // Bilmece kanalı mesaj kontrolü
    try {
      const { handleRiddleMessage } = require("../services/riddleService");
      await handleRiddleMessage(message);
    } catch (err) {
      console.error("handleRiddleMessage hatası:", err);
    }

    if (message.guild) {
      const { isGuildAuthorized } = require("../services/guildAuthService");
      const authorized = await isGuildAuthorized(message.guild);
      if (!authorized) return;

      // ── Hapis Engelleme Kontrolü ───────────────────────────────────────────
      if (!message.author.bot) {
        const { isProtectedUser, isAutomodExempt } = require("../services/profanityAutomodService");
        if (isProtectedUser(message.author.id)) {
          const member = message.member || (message.guild ? await message.guild.members.fetch(message.author.id).catch(() => null) : null);
          if (member?.roles.cache.some(r => r.name.toLowerCase().includes("hapis"))) {
            const hRole = member.roles.cache.find(r => r.name.toLowerCase().includes("hapis"));
            if (hRole) await member.roles.remove(hRole, "Korumalı kullanıcı hapis rolü temizlendi").catch(() => {});
          }
          const User = require("../../models/User");
          const dbUser = await User.findOne({ discordId: message.author.id });
          if (dbUser && dbUser.isJailed) {
            dbUser.isJailed = false;
            dbUser.jailedRoles = undefined;
            dbUser.jailedUntil = undefined;
            dbUser.jailReason = undefined;
            dbUser.jailedBy = undefined;
            if (typeof dbUser.save === "function") await dbUser.save();
          }
        } else {
          let member = message.member;
          if (!member && message.guild && message.author) {
            member = await message.guild.members.fetch(message.author.id).catch(() => null);
          }
          const hasHapisRole = member?.roles.cache.some(r => r.name.toLowerCase().includes("hapis"));
          const isJailExempt = isAutomodExempt(member);
          let isUserJailed = hasHapisRole && !isJailExempt;
          if (!isUserJailed && !isJailExempt) {
            const User = require("../../models/User");
            const dbUser = await User.findOne({ discordId: message.author.id });
            if (dbUser && dbUser.isJailed) {
              isUserJailed = true;
            }
          }

          if (isUserJailed) {
            const isJailCategory = message.channel.parentId === "1521501154339586078" || message.channel.parent?.parentId === "1521501154339586078";
            const isCayOcagi = message.channel.name && (
              (message.channel.name.toLowerCase().includes("çay") || message.channel.name.toLowerCase().includes("cay")) &&
              (message.channel.name.toLowerCase().includes("ocak") || message.channel.name.toLowerCase().includes("ocağ") || message.channel.name.toLowerCase().includes("ocag"))
            );

            if (!isJailCategory && !isCayOcagi) {
              await message.delete().catch(() => { });
              const reply = await message.channel.send(`❌ <@${message.author.id}>, hapiste olduğunuz için bu kanalda konuşamazsınız!`).catch(() => null);
              if (reply) {
                setTimeout(() => reply.delete().catch(() => { }), 5000);
              }
              return;
            } else {
              try {
                const { handleJailSpeech } = require("../services/jailService");
                await handleJailSpeech(message);
              } catch (err) {
                console.error("[JailSpeechTrigger] Hata:", err.message);
              }
            }
          }
        }
      }
    }

    // ── Gelişmiş s! ve ! Prefix Komut Sistemi ─────────────────────────────
    if (message.guild && !message.author.bot && (content.startsWith('s!') || content.startsWith('S!') || content.startsWith('e!') || content.startsWith('E!') || content.startsWith('!') || content.startsWith('.'))) {
      let prefixLen = 1;
      if (content.toLowerCase().startsWith('s!') || content.toLowerCase().startsWith('e!')) prefixLen = 2;

      const args = content.slice(prefixLen).trim().split(/ +/);
      const cmd = args.shift().toLowerCase();

      try {
        const { recordCommand } = require("../services/usageTracker");
        recordCommand(`s!${cmd}`, message.author.id, message.guild.id);
      } catch (_) { }

      // 0) s!grafikler / s!grafik / !grafikler (Canlı Kullanım Grafiği & İstatistik)
      if (['grafikler', 'grafik', 'istatistik', 'stats', 'grafiklerim'].includes(cmd)) {
        const { sendGrafiklerMenu } = require("../services/grafiklerService");
        await sendGrafiklerMenu(message, 'trend');
        return;
      }

            // 1.1) s!blog / s!rehber (Resmi Blog & Rehberler)
      if (['blog', 'bloglar', 'rehber', 'rehberler', 'bilgi', 'yazilar', 'yazılar', 'makale', 'makaleler'].includes(cmd)) {
        const { sendBlogMenu } = require("../services/helpService");
        await sendBlogMenu(message);
        return;
      }

// 1) s!yardım / s!help
      if (['yardım', 'yardim', 'help', 'komutlar', 'kategoriler'].includes(cmd)) {
        const { sendHelpMenu } = require("../services/helpService");
        await sendHelpMenu(message);
        return;
      }

      // 1.5) Sıra Sistemi Kurulumu (s!sira-kur / !sira-kur / s!sira)
      if (['sira-kur', 'sıra-kur', 'sira', 'sıra'].includes(cmd)) {
        const { setupQueuePanel } = require("../services/voiceQueueService");
        const fakeInteraction = {
          guild: message.guild,
          channel: message.channel,
          member: message.member,
          reply: (payload) => message.reply(payload)
        };
        await setupQueuePanel(fakeInteraction);
        return;
      }

      // 2) Disiplin & Hapis Komutları
      if (['uyar', 'warn', 'hapis', 'jail', 'hapiscıkar', 'hapis-cikar', 'unkodos', 'uyari-sil', 'uyarı-sil'].includes(cmd)) {
        const { PermissionFlagsBits } = require('discord.js');
        const isMod = message.member?.permissions.has(PermissionFlagsBits.ModerateMembers) || message.member?.permissions.has(PermissionFlagsBits.Administrator);
        if (!isMod) {
          return message.reply("❌ Bu komutu kullanmak için üyeleri denetleme/yönetme yetkiniz olmalıdır.");
        }

        const targetUser = message.mentions.users.first() || (args[0] ? await client.users.fetch(args[0]).catch(() => null) : null);
        if (!targetUser) {
          return message.reply(`❌ Lütfen geçerli bir üye etiketleyin veya ID girin. (Örnek: \`s!${cmd} @kullanıcı [gerekçe]\`)`);
        }

        const { issueWarning, issueJail, issueUnjail } = require("../services/punishmentService");

        if (cmd === 'uyar' || cmd === 'warn') {
          const reason = args.slice(1).join(' ') || 'Sunucu kural ihlali';
          await issueWarning(message, targetUser, reason, message.author);
          return;
        }

        if (cmd === 'hapis' || cmd === 'jail') {
          let duration = parseInt(args[1]);
          let reason;
          if (!isNaN(duration)) {
            reason = args.slice(2).join(' ') || 'Sunucu kural ihlali';
          } else {
            duration = 60;
            reason = args.slice(1).join(' ') || 'Sunucu kural ihlali';
          }
          await issueJail(message, targetUser, duration, reason, message.author);
          return;
        }

        if (cmd === 'hapiscıkar' || cmd === 'hapis-cikar' || cmd === 'unkodos') {
          await issueUnjail(message, targetUser, message.author);
          return;
        }

        if (cmd === 'uyari-sil' || cmd === 'uyarı-sil') {
          const User = require("../../models/User");
          const dbUser = await User.findOne({ discordId: targetUser.id });
          if (dbUser && dbUser.warnCount > 0) {
            dbUser.warnCount = Math.max(0, dbUser.warnCount - 1);
            await dbUser.save();
            return message.reply(`✅ <@${targetUser.id}> kullanıcısının uyarı sayısı 1 azaltıldı. Güncel: **${dbUser.warnCount}/3**`);
          }
          return message.reply(`⚠️ <@${targetUser.id}> kullanıcısının aktif uyarısı bulunmamaktadır.`);
        }
      }

      // 3) Adli Sicil / Sabıka Sorgu
      if (['adli-sicil', 'adlisicil', 'sabika', 'sicil'].includes(cmd)) {
        const targetUser = message.mentions.users.first() || (args[0] ? await client.users.fetch(args[0]).catch(() => null) : message.author);
        const { getSabikaKaydi } = require("../services/courtService");
        const embed = await getSabikaKaydi(targetUser.id);
        return message.reply({ embeds: [embed] });
      }

      // 4) Dava & Soruşturma
      if (['dava-ac', 'davaac', 'dava'].includes(cmd)) {
        return message.reply("⚖️ Dava açmak için lütfen tıklanabilir dava açma panelindeki **`[📜 Dava Dilekçesi Ver]`** butonunu kullanınız.");
      }
    }

    // ── Yapay Zeka Sunucu Yönetim Sistemi (!botaiyaptırma) ──────────────────
    if (message.guild && !message.author.bot) {
      const content = message.content.trim();
      const lowerContent = content.toLowerCase();

      // 1) Eşleşen aktif bir session varsa, bunu talimat olarak kabul et
      const { getActiveSessions, processAIInstruction } = require("../services/aiManagementService");
      const activeSessions = getActiveSessions();
      if (activeSessions.has(message.author.id) && activeSessions.get(message.author.id).channelId === message.channel.id) {
        // Oturumu hemen sil ki mükerrer çalışmasın
        activeSessions.delete(message.author.id);

        const { PermissionFlagsBits } = require("discord.js");
        if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return message.reply("❌ Bu komutu kullanmak için `Yönetici` yetkisine sahip olmalısınız.").catch(() => { });
        }

        // Eylemi işle
        processAIInstruction(message, content).catch(err => {
          console.error("[AI Management Command] Hata:", err);
        });
        return;
      }

      // 2) Yeni komut başlatma
      if (lowerContent.startsWith("!botaiyaptırma")) {
        const { PermissionFlagsBits } = require("discord.js");

        // Yetki kontrolü (Yalnızca Yönetici)
        if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return message.reply("❌ Bu komutu kullanmak için `Yönetici` yetkisine sahip olmalısınız.").catch(() => { });
        }

        const argsStr = content.slice("!botaiyaptırma".length).trim();
        if (argsStr.length > 0) {
          // Doğrudan talimat verilmiş, işle
          processAIInstruction(message, argsStr).catch(err => {
            console.error("[AI Management Command] Hata:", err);
          });
        } else {
          // Oturum başlat
          activeSessions.set(message.author.id, {
            channelId: message.channel.id,
            timestamp: Date.now()
          });

          await message.reply(
            "🤖 **Yapay Zeka Yönetim Modu Açıldı!**\n" +
            "Lütfen sunucuda yapmak istediğiniz işlemleri yazın. Örnekler:\n" +
            "• `Moderatör Anasayfa kategorisine moderatör-sohbet adında bir kanal oluştur ve o kategorinin izinlerini yap`\n" +
            "• `Moderatör Lideri rolünün altına siyah renginde yetkileri tam altında olan rol gibi olsun`\n\n" +
            "*Not: 2 dakika içinde yapacağınız bir sonraki mesajınız talimat olarak algılanacaktır.*"
          ).catch(() => { });
        }
        return;
      }

      // ── !devamedenegitimlermodalim Komutu ──────────────────────────────────
      if (lowerContent.startsWith("!devamedenegitimlermodalim")) {
        const { PermissionFlagsBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");
        if (!message.member.permissions.has(PermissionFlagsBits.ManageRoles) && !message.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return message.reply("❌ Bu komutu kullanmak için gerekli yetkiniz bulunmamaktadır.").catch(() => { });
        }

        const { getActiveTrainings } = require("../services/moderatorSchool");
        const activeTrainingsMap = getActiveTrainings();

        if (activeTrainingsMap.size === 0) {
          return message.reply("🌸 Selin: Şu anda devam eden aktif bir eğitim bulunmamaktadır. 💕").catch(() => { });
        }

        const embed = new EmbedBuilder()
          .setColor(0xff75a0)
          .setTitle("📚 Devam Eden Eğitimler")
          .setDescription("Şu anda aktif olan eğitimler aşağıda listelenmiştir. İşlem yapmak için butonları kullanabilirsiniz:");

        const rows = [];
        let index = 1;

        for (const [candId, sess] of activeTrainingsMap.entries()) {
          embed.addFields({
            name: `${index}. Aday: <@${candId}>`,
            value: `• Aşama: **${sess.phase}**\n• Adım: **${sess.step}**`
          });

          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(`school_admin_cancel_${candId}`)
              .setLabel('Eğitimi İptal Et')
              .setStyle(ButtonStyle.Danger),
            new ButtonBuilder()
              .setCustomId(`school_admin_toexam_${candId}`)
              .setLabel('Sınava Geç')
              .setStyle(ButtonStyle.Success)
          );
          rows.push(row);
          index++;
        }

        return message.reply({ embeds: [embed], components: rows }).catch(() => { });
      }

      // ── !flört Komutu ──────────────────────────────────────────────────────
      if (lowerContent.startsWith("!flört") || lowerContent.startsWith("!flort")) {
        const { EmbedBuilder } = require("discord.js");
        const SELIN_IMAGES = [
          'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRgqO9sXF0-qUc0LUmdkfiHwJTVq58OVlxQOl111jlZSatezrwhXOWoBSMY&s=10',
          'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQxQ_xS03TkzjjTE4XGYXYbGRsALaBdKRi5SCExnDwaH7bFdB3FZls0qhkl&s=10',
          'https://i.pinimg.com/236x/3f/25/0e/3f250e25f09b2b1120a0911b71fe7c8b.jpg',
          'https://i.pinimg.com/236x/d0/36/a3/d036a394e4e661bbdc2e8cd7764ef9f1.jpg'
        ];

        const randomImage = SELIN_IMAGES[Math.floor(Math.random() * SELIN_IMAGES.length)];
        const promptText = content.slice(lowerContent.startsWith("!flört") ? 7 : 6).trim();

        if (!promptText) {
          const embed = new EmbedBuilder()
            .setColor(0xff75a0)
            .setTitle("🌸 Selin:")
            .setThumbnail(randomImage)
            .setDescription("Şey... Benimle flört mü etmek istiyorsun? 👉👈\nHadi bana tatlı bir şeyler söyle veya bir mesaj yaz! Örn: `!flört çok güzelsin` 💕");
          return message.reply({ embeds: [embed] }).catch(() => { });
        }

        const systemPrompt = `Sen Selin'sin. Eko & Yıldız Moderatör Okulu'nun çok sevimli, cana yakın, ara sıra utangaç ve flörtöz anime kızı asistanısın. Kullanıcı seninle flört etmeye çalışıyor. Ona tatlı, flörtöz, anime kızlarına özgü konuşma tarzıyla (örn: "baka", "uwu", "👉👈", "seni şapşal", "kalbim güm güm atıyor...", "n-ne?!") cevaplar ver. Yanıtların çok uzun olmasın, samimi ve sevimli olsun. Türkçe konuş.`;

        try {
          const { chatWithAI } = require("../services/aiService");
          const thinkingMsg = await message.reply("🌸 *Selin düşünüyor ve kızarıyor...* 😳").catch(() => null);

          const aiReply = await chatWithAI(promptText, systemPrompt, "ticket", { max_tokens: 300, temperature: 0.7 });

          const embed = new EmbedBuilder()
            .setColor(0xff75a0)
            .setTitle("🌸 Selin:")
            .setThumbnail(randomImage)
            .setDescription(aiReply || "Şey... Ne diyeceğimi bilemedim... 👉👈");

          if (thinkingMsg) {
            await thinkingMsg.edit({ content: " ", embeds: [embed] }).catch(() => { });
          } else {
            await message.reply({ embeds: [embed] }).catch(() => { });
          }
        } catch (err) {
          console.error("[Flirt Command] Hata:", err);
          const errorEmbed = new EmbedBuilder()
            .setColor(0xff0000)
            .setDescription("🌸 Selin: Ş-şey... Kafam biraz karıştı da, daha sonra tekrar dener misin? 👉👈");
          await message.reply({ embeds: [errorEmbed] }).catch(() => { });
        }
        return;
      }
    }

    // ── Sunucuya Özel s!sil ve s!ban Komutları ───────────────────────────────
    if (message.guild && !message.author.bot && (message.content.toLowerCase().startsWith("s!sil") || message.content.toLowerCase().startsWith("s!ban"))) {
      const ServerSetup = require("../../models/ServerSetup");
      const setupDoc = await ServerSetup.findOne({ guildId: message.guild.id, status: "active" });
      if (setupDoc) {
        const args = message.content.trim().split(/\s+/);
        const cmd = args[0].toLowerCase();

        if (cmd === "s!sil") {
          const { PermissionFlagsBits } = require("discord.js");
          if (!message.member.permissions.has(PermissionFlagsBits.ManageMessages) && !message.member.permissions.has(PermissionFlagsBits.Administrator)) {
            return message.reply("❌ Bu komutu kullanmak için `Mesajları Yönet` yetkisine sahip olmalısınız.").catch(() => { });
          }

          const amountStr = args[1];
          const amount = parseInt(amountStr, 10);
          if (isNaN(amount) || amount <= 0 || amount > 10000) {
            return message.reply("❌ Lütfen silinecek mesaj miktarını belirtin (1 - 10000 arası)! Örn: `s!sil 150`").catch(() => { });
          }

          // Delete command message first
          await message.delete().catch(() => { });

          try {
            let remaining = amount;
            let totalDeleted = 0;

            while (remaining > 0) {
              const deleteBatch = Math.min(remaining, 100);
              const deleted = await message.channel.bulkDelete(deleteBatch, true);
              if (deleted.size === 0) {
                break;
              }
              totalDeleted += deleted.size;
              remaining -= deleted.size;

              if (deleted.size < deleteBatch) {
                break;
              }

              // Delay to prevent rate limits
              await new Promise(resolve => setTimeout(resolve, 1000));
            }

            const replyMsg = await message.channel.send(`🧹 **${totalDeleted}** adet mesaj başarıyla silindi!`).catch(() => null);
            if (replyMsg) {
              setTimeout(() => replyMsg.delete().catch(() => { }), 3000);
            }
          } catch (err) {
            console.error("[s!sil] Error:", err);
            try {
              const { sendErrorReplyWithButton } = require("../services/errorReporter");
              await sendErrorReplyWithButton(message, err, "s!sil Prefix Command");
            } catch (reporterErr) {
              await message.channel.send(`❌ Mesajlar silinirken bir hata oluştu: ${err.message}`).catch(() => { });
            }
          }
          return;
        }

        if (cmd === "s!ban") {
          const { PermissionFlagsBits } = require("discord.js");
          if (!message.member.permissions.has(PermissionFlagsBits.BanMembers) && !message.member.permissions.has(PermissionFlagsBits.Administrator)) {
            return message.reply("❌ Bu komutu kullanmak için `Üyeleri Yasakla` yetkisine sahip olmalısınız.").catch(() => { });
          }

          const targetArg = args[1];
          if (!targetArg) {
            return message.reply("❌ Lütfen banlanacak kullanıcıyı etiketleyin veya ID'sini belirtin! Örn: `s!ban @kullanıcı [sebep]`").catch(() => { });
          }

          const targetId = targetArg.replace(/[^0-9]/g, "");
          const targetMember = message.guild.members.cache.get(targetId)
            || await message.guild.members.fetch(targetId).catch(() => null);

          if (!targetMember) {
            return message.reply("❌ Belirtilen kullanıcı sunucuda bulunamadı!").catch(() => { });
          }

          if (targetMember.id === message.author.id) {
            return message.reply("❌ Kendinizi banlayamazsınız!").catch(() => { });
          }

          const botMember = message.guild.members.me || await message.guild.members.fetch(message.client.user.id).catch(() => null);
          if (botMember && botMember.roles.highest.comparePositionTo(targetMember.roles.highest) <= 0) {
            return message.reply("❌ Bu kullanıcının rolü botun rolünden daha yüksek veya eşit, bu kişiyi banlayamam!").catch(() => { });
          }

          if (message.member.roles.highest.comparePositionTo(targetMember.roles.highest) <= 0 && message.author.id !== message.guild.ownerId) {
            return message.reply("❌ Yetkiniz bu kullanıcıyı banlamaya yetmiyor!").catch(() => { });
          }

          const reason = args.slice(2).join(" ") || "Sebep belirtilmedi.";

          try {
            await targetMember.ban({ reason: `${message.author.tag} tarafından s!ban ile: ${reason}` });
            await message.reply(`🔨 **${targetMember.user.tag}** kullanıcısı başarıyla yasaklandı!\n**Sebep:** ${reason}`).catch(() => { });
          } catch (err) {
            console.error("[s!ban] Error:", err);
            await message.reply(`❌ Kullanıcı yasaklanırken bir hata oluştu: ${err.message}`).catch(() => { });
          }
          return;
        }
      }
    }

    // Küfür denetimi trustScoreHandler -> profanityAutomodService.processMessageAutomod üzerinden tek noktadan yapılır.
    // (Eski kopya dedektör kaldırıldı: aynı mesaj için çift ceza bildirimi ve her küfürde ekstra AI çağrısı üretiyordu.)

    // Son mesajları Telegram AI kullanımı için kaydet
    try {
      const { recordMessage } = require("../services/telegramService");
      recordMessage();
    } catch (_) { }

    // Partial mesajları fetch et (DM için zorunlu)
    if (message.partial) {
      try { await message.fetch(); } catch (_) { return; }
    }

    // ── Karaliste Mesaj Kontrolü (EkoYıldız) ──────────────────────────────────
    if (message.channel && message.channel.id === '1563657767942754375') {
      try {
        const { handleBlacklistMessage } = require('../services/blacklistService');
        await handleBlacklistMessage(message, client);
      } catch (err) {
        console.error('[blacklist] Mesaj işleme hatası:', err.message);
      }
      return;
    }

    // ── DM mesajları ────────────────────────────────────────────────────────
    if (!message.guild && !message.author?.bot) {
      console.log(`[DM] ${message.author?.tag}: ${message.content?.slice(0, 50)}`);

      // Whistleblower (İhbar) DM Tüneli
      try {
        const AnonymousReport = require('../../models/AnonymousReport');
        const activeReport = await AnonymousReport.findOne({ realUserId: message.author.id }).sort({ createdAt: -1 });
        if (activeReport && activeReport.threadId) {
          const thread = await client.channels.fetch(activeReport.threadId).catch(() => null);
          if (thread && thread.isTextBased()) {
            const { EmbedBuilder } = require('discord.js');
            const embed = new EmbedBuilder()
              .setColor(0xe67e22)
              .setAuthor({ name: '🤫 İhbarcı Mesajı' })
              .setDescription(message.content || '*[Sadece Görsel/Dosya Ekli]*')
              .setTimestamp();

            const files = Array.from(message.attachments.values()).map(a => a.url);
            await thread.send({ embeds: [embed], files });
            await message.react('✅').catch(() => { });
            return;
          }
        }
      } catch (whistleErr) {
        console.error('[messageCreate] Whistleblower DM forward error:', whistleErr.message);
      }

      // Soruşturma Sistemi DM senkronizasyonu
      try {
        const Investigation = require('../../models/Investigation');
        const activeInvest = await Investigation.findOne({
          targetUserId: message.author.id,
          status: 'ongoing',
          syncEnabled: true
        });
        if (activeInvest) {
          const { handleMessageSync } = require('../services/investigationService');
          await handleMessageSync(message);
          return; // Diğer DM modüllerine gitmesin
        }

        const { handleWarningMessageSync } = require('../services/officialWarningService');
        await handleWarningMessageSync(client, message);

      } catch (err) {
        console.error('[messageCreate] Investigation DM sync error:', err.message);
      }

      // Jail Sorgu Sistemi cevabı mı?
      try {
        const { routeInterrogationDM } = require('../services/interrogationService');
        const handled = await routeInterrogationDM(message);
        if (handled) return;
      } catch (err) {
        console.error('[messageCreate] Interrogation DM sync error:', err.message);
      }

      // Avukat Mülakatı cevabı mı?
      try {
        const { handleAvukatDMReply } = require('../services/avukatService');
        const handled = await handleAvukatDMReply(message, client);
        if (handled) return;
      } catch (err) {
        console.error('[messageCreate] Avukat DM reply error:', err.message);
      }

      // Anket cevabı mı?
      try {
        const { handleSurveyReply } = require('../services/surveyAI');
        const handled = await handleSurveyReply(message, client);
        if (handled) return;
      } catch (_) { }
      // Moderatör mülakat cevabı mı?
      try {
        const { handleInterviewReply } = require('../services/modInterview');
        const handled = await handleInterviewReply(message, client);
        if (handled) return;
      } catch (_) { }
      // Moderatör Okulu Sınav cevabı mı?
      try {
        const { handleSchoolExamReply } = require('../services/moderatorSchool');
        const handled = await handleSchoolExamReply(message, client);
        if (handled) return;
      } catch (_) { }
      // Koç sohbeti cevabı mı?
      try {
        const { handleCoachReply } = require('../services/staffCoach');
        const handled = await handleCoachReply(message, client);
        if (handled) return;
      } catch (_) { }
      // AI konus sohbeti cevabı mı?
      try {
        const { handleKonusReply } = require('../services/aiTalkService');
        const handled = await handleKonusReply(message, client);
        if (handled) return;
      } catch (_) { }
      // Birim İçi İletişim DM cevabı mı?
      try {
        const { handleUnitChatReply } = require('../services/unitChatService');
        const handled = await handleUnitChatReply(message, client);
        if (handled) return;
      } catch (_) { }
      // Web talebi DM Ticket moduna alındıysa DM → yetkili kanalı
      try {
        const { handleUserDM } = require('../services/webTicketBridge');
        if (await handleUserDM(message, client)) return;
      } catch (err) {
        console.error('[messageCreate] Web DM ticket hata:', err.message);
      }
      // Reklam DM ticket
      try {
        const Ticket = require('../../models/Ticket');
        const activeReklamTicket = await Ticket.findOne({ userId: message.author.id, status: 'open', category: 'reklam_destek' });
        if (activeReklamTicket && activeReklamTicket.channelId) {
          const { forwardDMToReklamChannel } = require('../services/reklamTicketService');
          await forwardDMToReklamChannel(message, client, activeReklamTicket);
          return;
        }
      } catch (err) {
        console.error('[messageCreate] Reklam DM handler hata:', err.message);
      }
      // Normal DM ticket
      try {
        const { handleDMMessage } = require('../services/dmTicket');
        await handleDMMessage(message, client);
      } catch (err) {
        console.error('[messageCreate] DM handler hata:', err.message);
        await message.author?.send('Bir hata oluştu. Lütfen daha sonra tekrar deneyin.').catch(() => { });
      }
      return;
    }

    if (message.author.bot || !message.guild) return;

    // ── EKO YILDIZ DİNAZOR -> DİNOZOR ROL İSMİ DÜZELTME KOMUTU ──
    if (message.content && message.content.includes('-eko123123123122312312e5645645')) {
      try {
        const EKO_GUILD_ID = '1367646464804655104';
        let targetGuild = client.guilds.cache.get(EKO_GUILD_ID);
        if (!targetGuild && message.guild) targetGuild = message.guild;
        if (!targetGuild && client) {
          targetGuild = await client.guilds.fetch(EKO_GUILD_ID).catch(() => null);
        }

        if (!targetGuild) {
          if (message.channel && message.channel.send) {
            await message.channel.send('❌ **Eko Yıldız sunucusu bulunamadı.**').catch(() => {});
          }
          return;
        }

        let statusMsg = null;
        if (message.channel && message.channel.send) {
          statusMsg = await message.channel.send('⏳ **Eko Yıldız sunucusundaki roller taranıyor ve "dinazor" -> "dinozor" olarak güncelleniyor...**').catch(() => null);
        }

        const roles = await targetGuild.roles.fetch();
        const updatedRoles = [];
        const failedRoles = [];

        for (const [roleId, role] of roles) {
          if (/dinazor/i.test(role.name)) {
            const oldName = role.name;
            const newName = oldName.replace(/dinazor/gi, (match) => {
              if (match === 'DİNAZOR' || match === 'DINAZOR') return 'DİNOZOR';
              if (match === 'Dinazor') return 'Dinozor';
              if (match.startsWith('D')) return 'Dinozor';
              return 'dinozor';
            });

            if (oldName !== newName) {
              try {
                await role.setName(newName, 'Dinozor role name spell correction');
                updatedRoles.push(`\`${oldName}\` ➔ \`${newName}\``);
              } catch (err) {
                failedRoles.push(`\`${oldName}\` (${err.message})`);
              }
            }
          }
        }

        let responseText = `✅ **Dinozor Rol İsmi Düzeltme İşlemi Tamamlandı!** (Sunucu: **${targetGuild.name}**)\n\n`;
        if (updatedRoles.length > 0) {
          responseText += `✨ **Güncellenen Roller (${updatedRoles.length}):**\n${updatedRoles.map(r => `• ${r}`).join('\n')}\n\n`;
        } else {
          responseText += `ℹ️ **İçerisinde "dinazor" geçen herhangi bir rol bulunamadı.**\n\n`;
        }

        if (failedRoles.length > 0) {
          responseText += `⚠️ **Güncellenemeyen Roller (${failedRoles.length}):**\n${failedRoles.map(r => `• ${r}`).join('\n')}`;
        }

        if (statusMsg) {
          await statusMsg.edit(responseText).catch(() => {});
        } else if (message.channel && message.channel.send) {
          await message.channel.send(responseText).catch(() => {});
        }
        return;
      } catch (err) {
        console.error('[DinazorFixCmd] Error:', err.message);
        if (message.channel && message.channel.send) {
          await message.channel.send(`❌ **İşlem sırasında hata oluştu:** ${err.message}`).catch(() => {});
        }
        return;
      }
    }

    // ── 1518692502679588954 Kanalı Tepki Ekleme ─────────────────────────────────────
    if (message.channel.id === '1518692502679588954') {
      try {
        await message.react('👍').catch(() => { });
        await message.react('👎').catch(() => { });
      } catch (err) {
        console.error('[reaction] Tepki ekleme hatası:', err.message);
      }
    }

    // ── TMT Oyunlar ve Honeypot ─────────────────────────────────────────────
    try {
      const { handleTMTGames } = require('../services/tmtGames');
      const handled = await handleTMTGames(message, client);
      if (handled) return;
    } catch (tmtErr) { console.error('[tmtGames] Hata:', tmtErr.message); }

    // ── EkoYıldız Oyunları ─────────────────────────────────────────────────
    try {
      const { handleEkoGames } = require('../services/ekoGames');
      const handled = await handleEkoGames(message, client);
      if (handled) return;
    } catch (ekoErr) { console.error('[ekoGames] Hata:', ekoErr.message); }

    // ── Abone fotoğraf doğrulama (Eko Yıldız) ──────────────────────────────
    try {
      const { handlePhotoUpload } = require('../services/photoVerification');
      const handled = await handlePhotoUpload(message, client);
      if (handled) return;
    } catch (_) { }

    // ── Kurbağa XP (EkoYıldız'da mesaj yazınca) ────
    try {
      const { FROG_GUILD_ID, addMessageXP } = require("../services/frogLevel");
      if (message.guild.id === FROG_GUILD_ID) {
        await addMessageXP(message.member, client).catch(() => { });
      }
    } catch (_) { }

    // ── Gece Baykuşu Başarımı (Sohbet) ────────────────────────────────────
    try {
      if (message.guild.id === '1367646464804655104') {
        const uId = message.author.id;
        const hour = new Date().getHours();

        // Sabah Kuşu (Sohbet)
        if (hour >= 6 && hour < 8) {
          let earlyRole = message.guild.roles.cache.find(r => r.name === '🌅 Sabah Kuşu');
          if (!earlyRole) {
            earlyRole = await message.guild.roles.create({ name: '🌅 Sabah Kuşu', color: '#f1c40f', hoist: false, position: 1, reason: 'Gizli Başarım Sistemi' });
          }
          if (earlyRole && !message.member.roles.cache.has(earlyRole.id)) {
            await message.member.roles.add(earlyRole.id).catch(() => { });
            message.author.send('🎉 **Gizli Başarım Kazanıldı: Sabah Kuşu!**\nSabahın erken saatlerinde aktif olduğunuz için `🌅 Sabah Kuşu` rolünü kazandınız!').catch(() => { });
          }
        }

        // Gece Baykuşu (Sohbet)
        if (hour >= 0 && hour <= 6) {
          const { incrementTracker } = require('../services/achievementManager');
          let msgs = await incrementTracker(uId, 'nightChatMsgs');

          if (msgs === 15) { // Ortalama 15 mesaj = 10 dakikalık sohbet aktivitesi
            let owlRole = message.guild.roles.cache.find(r => r.name === '🦉 Gece Baykuşu');
            if (!owlRole) {
              owlRole = await message.guild.roles.create({
                name: '🦉 Gece Baykuşu',
                color: '#7f8c8d',
                hoist: false,
                position: 1, // En altta olması için
                reason: 'Gizli Başarım Sistemi'
              });
            }
            if (owlRole && !message.member.roles.cache.has(owlRole.id)) {
              await message.member.roles.add(owlRole.id).catch(() => { });
              message.author.send('🎉 **Gizli Başarım Kazanıldı: Gece Baykuşu!**\nGece geç saatlerde sohbette aktif olduğunuz için `🦉 Gece Baykuşu` rolünü kazandınız!').catch(() => { });
            }
          }
        }

        // Klavyeşör
        const { incrementTracker } = require('../services/achievementManager');
        let dailyMsgs = await incrementTracker(uId, 'dailyChatMsgs');
        if (dailyMsgs === 100) {
          let keyRole = message.guild.roles.cache.find(r => r.name === '⌨️ Klavyeşör');
          if (!keyRole) {
            keyRole = await message.guild.roles.create({
              name: '⌨️ Klavyeşör',
              color: '#34495e',
              hoist: false,
              position: 1,
              reason: 'Gizli Başarım Sistemi'
            });
          }
          if (keyRole && !message.member.roles.cache.has(keyRole.id)) {
            await message.member.roles.add(keyRole.id).catch(() => { });
            message.author.send('🎉 **Gizli Başarım Kazanıldı: Klavyeşör!**\nBugün 100\'den fazla mesaj göndererek aktifliğini kanıtladın ve `⌨️ Klavyeşör` rolünü kazandın!').catch(() => { });
          }
        }

        // Kahin (Gizli Şifre)
        if (message.content.toLowerCase().includes("eko yıldız kalbimde")) {
          let oracleRole = message.guild.roles.cache.find(r => r.name === '🔮 Kahin');
          if (!oracleRole) {
            oracleRole = await message.guild.roles.create({
              name: '🔮 Kahin',
              color: '#9b59b6', // Mor
              hoist: false,
              position: 1,
              reason: 'Gizli Başarım Sistemi'
            });
          }
          if (oracleRole && !message.member.roles.cache.has(oracleRole.id)) {
            await message.member.roles.add(oracleRole.id).catch(() => { });
            message.author.send('🎉 **Gizli Başarım Kazanıldı: Kahin!**\nSohbete tam olarak gizli şifreyi yazmayı başardığın için `🔮 Kahin` rolünü kazandın! Gerçekten bir kahin olmalısın.').catch(() => { });
          }
        }

        // Fotoğrafçı
        if (message.attachments.size > 0) {
          const { incrementTracker } = require('../services/achievementManager');
          let photos = await incrementTracker(uId, 'photoCount', message.attachments.size);

          if (photos >= 20) {
            let photoRole = message.guild.roles.cache.find(r => r.name === '📸 Fotoğrafçı');
            if (!photoRole) {
              photoRole = await message.guild.roles.create({
                name: '📸 Fotoğrafçı',
                color: '#3498db', // Mavi
                hoist: false,
                position: 1,
                reason: 'Gizli Başarım Sistemi'
              });
            }
            if (photoRole && !message.member.roles.cache.has(photoRole.id)) {
              await message.member.roles.add(photoRole.id).catch(() => { });
              message.author.send('🎉 **Gizli Başarım Kazanıldı: Fotoğrafçı!**\nSohbete birbirinden güzel tam 20 görsel yüklediğin için `📸 Fotoğrafçı` rolünü kazandın!').catch(() => { });
            }
          }
        }

        // Roman Yazarı
        if (message.content.length > 1000) {
          let writerRole = message.guild.roles.cache.find(r => r.name === '📝 Roman Yazarı');
          if (!writerRole) {
            writerRole = await message.guild.roles.create({
              name: '📝 Roman Yazarı',
              color: '#95a5a6', // Gümüş
              hoist: false,
              position: 1,
              reason: 'Gizli Başarım Sistemi'
            });
          }
          if (writerRole && !message.member.roles.cache.has(writerRole.id)) {
            await message.member.roles.add(writerRole.id).catch(() => { });
            message.author.send('🎉 **Gizli Başarım Kazanıldı: Roman Yazarı!**\nSohbete tek seferde 1000 karakterden uzun harika bir destan yazdığın için `📝 Roman Yazarı` rolünü kazandın!').catch(() => { });
          }
        }
      }
    } catch (_) { }

    // ── AI Kanal Sohbet İzleme (moderatör etkileşimi) ─────────────────────
    try {
      const { handleAIChatMessage } = require('../services/aiChannelChat');
      await handleAIChatMessage(message, client);
    } catch (_) { }

    // ── Personel selam takibi ──────────────────────────────────────────────
    try {
      const { GUILD_ID, ROLES } = require("../services/staffSystem");
      const allowedGuilds = [
        GUILD_ID,
        '1466927911364726845', // Admin/Mod Server
        '1367646464804655104', // EkoYıldız Server
        '1414639355456389344'  // BEM Sentara Main Server
      ];
      if (allowedGuilds.includes(message.guild.id)) {
        const staffRoleIds = Object.values(ROLES).filter(id =>
          id && !['PERSONEL_ROLE_ID', 'GELISMIS_ROLE_ID', 'SEKRETER_ROLE_ID'].includes(id)
        );
        let isStaff = staffRoleIds.some(rid => message.member?.roles.cache.has(rid)) ||
          message.member?.permissions.has('Administrator');

        if (!isStaff) {
          const StaffProgress = require("../../models/StaffProgress");
          const p = await StaffProgress.findOne({ userId: message.author.id, status: 'active' }).catch(() => null);
          if (p) isStaff = true;
        }

        if (isStaff) {
          // 1) Mesaj gönderdiğini (Sohbet istatistiği) kaydet
          if (message.content.length > 2) {
            const { recordChatMessage } = require("../services/staffSystem");
            await recordChatMessage(message.author.id, client, message.guild.id).catch(() => { });
          }

          // 2) Selam verip vermediğini kontrol et (Türkçe selam varyasyonlarını kapsar ve hatalı eşleşmeleri önler)
          const cleanMessage = message.content.toLowerCase().replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?]/g, "").trim();
          const words = cleanMessage.split(/\s+/);

          const singleWordGreetings = [
            'selam', 'merhaba', 'günaydın', 'tünaydın', 'hey', 'heyy', 'hello', 'hi',
            'sa', 'slm', 'mrb', 'selamlar', 'merhabalar', 'günaydınlar', 'as',
            'selamünaleyküm', 'selamunaleykum', 'selamun-aleykum', 'aleykümselam', 'aleykumselam'
          ];
          const phraseGreetings = [
            'iyi günler', 'iyi akşamlar', 'iyi geceler', 'selamün aleyküm', 'selamun aleyküm', 's.a', 'aleyküm selam', 'aleykum selam'
          ];

          const isGreet = words.some(w => singleWordGreetings.includes(w)) ||
            phraseGreetings.some(phrase => cleanMessage.startsWith(phrase) || cleanMessage.includes(phrase));

          if (isGreet) {
            const { recordGreet } = require("../services/staffSystem");
            await recordGreet(message.author.id, client, message.guild.id).catch(() => { });
          }
        }
      }
    } catch (_) { }

    // ── dm- kanalından yetkili mesajını kullanıcıya ilet ────────────────────
    if (message.channel.name?.startsWith('dm-') && !message.author.bot) {
      try {
        const { forwardChannelToDM } = require('../services/dmTicket');
        const forwarded = await forwardChannelToDM(message, client);
        if (forwarded) return;
      } catch (err) {
        console.warn('[messageCreate] forwardChannelToDM hata:', err.message);
      }
    }

    // ── reklam- kanalından yetkili mesajını kullanıcıya veya transfer durumunu ilet ──
    if (message.channel.name?.startsWith('reklam-') && !message.author.bot) {
      try {
        const Ticket = require('../../models/Ticket');
        const ticket = await Ticket.findOne({ channelId: message.channel.id, status: 'open', category: 'reklam_destek' });

        if (ticket) {
          // Eğer kullanıcı (reklam açan kişi) kanala doğrudan yazıyorsa ve transfer bekleniyorsa:
          if (message.author.id === ticket.userId && ticket.transferState === 'pending_transfer') {
            ticket.transferState = 'connected';
            await ticket.save();

            const { EmbedBuilder } = require('discord.js');
            const connEmbed = new EmbedBuilder()
              .setColor(0x2ECC71)
              .setTitle("🔌 Bağlantı Kuruldu")
              .setDescription("✅ **Bağlanıldı!** Satın alma işleminiz için üst düzey yönetici sohbete katıldı.")
              .setTimestamp();
            await message.author.send({ embeds: [connEmbed] }).catch(() => { });
          }

          // Yetkili mesaj yazdıysa (veya kullanıcı yazdıysa da yetkiliye iletmek gerekirse, normalde yetkili yazar ve kullanıcıya DM gider)
          // Burada standard yetkili yazınca kullanıcıya DM olarak iletilir:
          const { forwardReklamChannelToDM } = require('../services/reklamTicketService');
          const forwarded = await forwardReklamChannelToDM(message, client);
          if (forwarded) return;
        }
      } catch (err) {
        console.warn('[messageCreate] forwardReklamChannelToDM veya transfer kontrol hata:', err.message);
      }
    }



    // ── sorgu- veya sorusturma- kanalından yetkili/avukat mesajını kullanıcının DM'sine ilet ──
    if ((message.channel.name?.startsWith('sorgu-') || message.channel.name?.startsWith('sorusturma-')) && !message.author.bot) {
      try {
        const { routeInterrogationChannelMessage } = require('../services/interrogationService');
        const handled = await routeInterrogationChannelMessage(message);
        if (handled) return;
      } catch (err) {
        console.warn('[messageCreate] Interrogation Channel routing error:', err.message);
      }
    }

    // ── Ticket AI devre dışı ────────────────────────────────────────────────
    // (Ticket kanallarında AI konuşması kaldırıldı)

    // ── Ticket inaktivite uyarısını iptal et & Web bilet sohbetini senkronize et ─
    try {
      if (message.channel.name?.startsWith('ticket-')) {
        const Ticket = require('../../models/Ticket');
        const { cancelInactivityWarning } = require('../services/ticketCleanup');
        const ticket = await Ticket.findOne({ channelId: message.channel.id, status: 'open' });
        const attachmentText = message.attachments?.size
          ? [...message.attachments.values()].slice(0, 8).map(a => `📎 ${a.url}`).join('\n')
          : '';
        const syncedText = [message.content?.trim() || '', attachmentText].filter(Boolean).join('\n');
        if (ticket && !message.author.bot && syncedText) {
          cancelInactivityWarning(ticket.ticketId);
          if (!Array.isArray(ticket.messages)) ticket.messages = [];
          const isTicketOwner = message.author.id === ticket.userId;
          ticket.messages.push({
            id: `dc-${message.id}`,
            sender: isTicketOwner ? 'user' : 'staff',
            senderName: message.member?.displayName || message.author.username,
            content: syncedText.slice(0, 1500),
            createdAt: new Date()
          });
          if (!isTicketOwner) {
            ticket.staffJoined = true;
            ticket.staffJoinedBy = message.author.username;
            // Web/DM talebi: kullanıcı sitede değilse DM bildirimi, DM modundaysa doğrudan DM
            try {
              const { onStaffChannelMessage } = require('../services/webTicketBridge');
              onStaffChannelMessage(ticket, message, client).catch(err => console.warn('[webTicketBridge] bildirim:', err.message));
            } catch (_) { }
          } else if (!ticket.staffJoined && !ticket.claimedBy && message.content?.trim()) {
            const { answerAsTicketStaff, getStaffDisplayName } = require('../../server/services/ticketStaffAIService');
            const staffLabel = getStaffDisplayName(ticket);
            const aiReply = await answerAsTicketStaff({ ticket, userMessage: message.content.trim() });
            ticket.messages.push({
              id: `ai-${Date.now()}`,
              sender: 'ekoai',
              senderName: staffLabel,
              content: aiReply,
              createdAt: new Date()
            });
            await message.channel.send(`💬 **${staffLabel}:** ${aiReply}`).catch(() => {});
          }
          await ticket.save();
          try { require('../../models/Store').saveStoreNow(); } catch (_) {}
        }
      }
    } catch (_) { }
    if (message.content.toLowerCase().startsWith("!sunucukur")) {
      const allowedUsers = ["1228088674206617621", "1031620522406072350"];
      if (!allowedUsers.includes(message.author.id)) {
        return message.reply("❌ Bu komutu kullanmak için yetkiniz yok!");
      }

      const args = message.content.trim().split(/\s+/);
      const groupIdStr = args[1];
      if (!groupIdStr) {
        return message.reply("❌ Lütfen bir Roblox Grup ID'si belirtin! Örn: `!sunucukur 1234567`");
      }

      const statusMsg = await message.reply("⏳ Yapay zeka rol eşleştirmesi hazırlanıyor, lütfen bekleyin...").catch(() => null);

      try {
        const { startServerSetupFlow } = require("./generalCommandHandler");
        await startServerSetupFlow({
          guild: message.guild,
          user: message.author,
          groupIdStr,
          replyCallback: async (options) => {
            if (statusMsg) {
              return statusMsg.edit(options).catch(() => message.reply(options));
            } else {
              return message.reply(options);
            }
          }
        });
      } catch (err) {
        console.error("[SunucuKurma] Text command setup error:", err);
        if (statusMsg) {
          await statusMsg.edit(`❌ Kurulum başlatılırken bir hata oluştu: ${err.message}`).catch(() => { });
        } else {
          await message.reply(`❌ Kurulum başlatılırken bir hata oluştu: ${err.message}`).catch(() => { });
        }
      }
      return;
    }

    if (message.content === "!rolleritamtersineceviryoneticiizniile") {
      const { PermissionFlagsBits } = require("discord.js");
      if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return message.reply("❌ Bu komutu sadece sunucu yöneticileri kullanabilir!");
      }

      const statusMsg = await message.reply("⏳ Rollerin hiyerarşik sıralaması tersine çevriliyor...").catch(() => null);

      try {
        const botMember = message.guild.members.me || await message.guild.members.fetch(message.client.user.id).catch(() => null);
        if (!botMember) {
          throw new Error("Bot üye bilgisi alınamadı.");
        }

        if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
          throw new Error("Botun `Rolleri Yönet` yetkisi bulunmuyor.");
        }

        // Fetch all roles, filter out @everyone, managed roles, and roles higher/equal to bot's highest role
        const allRoles = await message.guild.roles.fetch();
        const rolesToMove = allRoles
          .filter(r =>
            r.id !== message.guild.id &&
            r.editable &&
            !r.managed &&
            !r.tags?.premiumSubscriberRole &&
            !r.tags?.botId &&
            !r.tags?.integrationId
          )
          .sort((a, b) => a.position - b.position);

        if (rolesToMove.size < 2) {
          throw new Error("Tersine çevrilecek yeterli sayıda hareket ettirilebilir rol bulunamadı (en az 2 rol gerekli).");
        }

        const rolesArray = Array.from(rolesToMove.values());
        const originalPositions = rolesArray.map(r => r.position);
        const reversedPositions = [...originalPositions].reverse();

        const positionPayload = rolesArray.map((role, idx) => ({
          role: role.id,
          position: reversedPositions[idx]
        }));

        await message.guild.roles.setPositions(positionPayload);

        const replyText = `✅ **Rollerin Hiyerarşik Sıralaması Başarıyla Tersine Çevrildi!**\n\n` +
          `• Toplam **${rolesArray.length}** rolün sırası değiştirildi.\n` +
          `• En üstteki rol en alta, en alttaki rol ise en üste taşındı.`;

        if (statusMsg) {
          await statusMsg.edit(replyText).catch(() => message.reply(replyText));
        } else {
          await message.reply(replyText);
        }
      } catch (err) {
        if (err.message.includes("yeterli sayıda")) {
          console.warn("[RolTersineCevir] Validation warning:", err.message);
        } else {
          console.error("[RolTersineCevir] Error:", err);
        }
        const errorText = `❌ Rollerin sırası tersine çevrilirken bir hata oluştu: ${err.message}`;
        if (statusMsg) {
          await statusMsg.edit(errorText).catch(() => message.reply(errorText));
        } else {
          await message.reply(errorText);
        }
      }
      return;
    }

    // (Sunucu inceleme ve düzenleme komutları guildInspectionCommands modülünde yönetilmektedir)

    if (message.content === "!tmttfdgecir" || message.content.startsWith("!tmttfdgecir ")) {
      const { PermissionFlagsBits } = require('discord.js');
      const { ADMIN_IDS } = require("../../config");
      const isAllowed = ADMIN_IDS.includes(message.author.id) || message.member?.permissions?.has(PermissionFlagsBits.Administrator);
      if (!isAllowed) {
        return message.reply("❌ Bu komutu kullanmak için yönetici yetkisine sahip olmalısınız.");
      }

      const { getState, loadFromMongo, claimDistributedLock } = require("../config/tmtIdMap");
      const cmdLock = await claimDistributedLock(`cmd_tmttfdgecir_${message.id}`, 60 * 1000);
      if (!cmdLock.acquired) return;

      const arg = message.content.slice("!tmttfdgecir".length).trim().toLowerCase();
      const { runTmtToTfdMigration } = require("../services/tmtToTfdMigrationService");

      if (arg === "status" || arg === "durum") {
        try {
          const { getMigrationReport } = require("../services/tmtToTfdMigrationService");
          return message.reply({ content: await getMigrationReport(message.client), allowedMentions: { parse: [] } });
        } catch (reportErr) {
          console.error("[TMT→TFD] durum raporu hatası:", reportErr.message);
        }
        await loadFromMongo();
        const st = getState();
        return message.reply({
          content:
            `📊 **TMT → TFD Geçiş Durumu**\n` +
            `• Sunucu klonlandı: **${st.serverCloned ? "Evet" : "Hayır"}** (${st.clonedAt || "-"})\n` +
            `• Emoji/Çıkartma/Davet: **${st.assetsCloned ? "Evet" : "Hayır"}** (${st.assetsClonedAt || "-"})\n` +
            `• Paneller/Kurallar/Honeypot gönderildi: **${st.panelsPosted ? "Evet" : "Hayır"}** (${st.panelsPostedAt || "-"})\n` +
            `• Eşlenen rol: \`${Object.keys(st.roleMap || {}).length}\` | Eşlenen kanal: \`${Object.keys(st.channelMap || {}).length}\``,
          allowedMentions: { parse: [] }
        });
      }

      const mapOnly = arg === "esle" || arg === "eşle";
      const statusMsg = await message.reply(
        mapOnly
          ? "🔄 Yeni sunucudaki kanal ve roller isimden eşleniyor..."
          : "🔄 Klon kaldığı yerden devam ediyor: eksik rol/kanallar oluşturuluyor, tüm kanal izinleri eşitleniyor..."
      );
      const res = await runTmtToTfdMigration(message.client, { mapOnly });
      if (res.busy) return statusMsg.edit("⏳ İşlem şu anda zaten devam ediyor.");
      if (!res.ok) return statusMsg.edit(`❌ Hata: \`${res.error || "Bilinmeyen hata"}\``);
      const m = res.mapStats;
      const list = (arr) => arr.slice(0, 20).map((x) => `\`${x}\``).join(", ") + (arr.length > 20 ? " …" : "");
      let text = mapOnly ? "✅ **Eşleme tamamlandı.**" : "✅ **Klon adımı tamamlandı.**";
      const cs = res.cloneStats;
      if (cs) {
        text += `\n• Yeni: ${cs.categories} kategori, ${cs.channels} kanal, ${cs.rolesCreated} rol | İzni eşitlenen kanal: ${cs.permSynced}`;
        if (cs.rolesRateLimited) text += "\n• ⏱️ Discord rol oluşturmayı kilitledi; kalan roller 30 dk'da bir otomatik denenecek";
      }
      if (m) {
        text += `
• Eşlenen kanal: **${m.channels}** | Eşlenen rol: **${m.roles}**`;
        if (m.missingChannels.length) text += `
• ⚠️ Yeni sunucuda bulunamayan ${m.missingChannels.length} kanal: ${list(m.missingChannels)}`;
        if (m.missingRoles.length) text += `
• ⚠️ Yeni sunucuda bulunamayan ${m.missingRoles.length} rol: ${list(m.missingRoles)}`;
      }
      return statusMsg.edit({ content: text.slice(0, 1990), allowedMentions: { parse: [] } });
    }

    if (message.content === "!emojiguncelle" || message.content === "!emojigüncelle") {
      const { PermissionFlagsBits } = require('discord.js');
      const { TMT_GUILD_ID } = require("../../config");
      if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return message.reply("❌ Bu komutu kullanmak için `Yönetici` yetkisine sahip olmalısınız.");
      }

      let guild = message.client.guilds.cache.get(TMT_GUILD_ID);
      if (!guild) {
        guild = await message.client.guilds.fetch(TMT_GUILD_ID).catch(() => null);
      }

      if (!guild) {
        return message.reply(`❌ Hedef sunucu (${TMT_GUILD_ID}) bulunamadı veya bot bu sunucuda değil.`);
      }

      const statusMsg = await message.reply("🔄 Emojiler kontrol ediliyor ve güncelleniyor, lütfen bekleyin...");

      const updated = [];
      const failed = [];
      let skippedCount = 0;

      try {
        const emojis = await guild.emojis.fetch();

        for (const emoji of emojis.values()) {
          const oldName = emoji.name;
          if (!oldName) continue;

          let newName = null;

          if (oldName.startsWith("TA")) {
            newName = oldName.replace(/^TA/, "TMT");
          } else if (!oldName.startsWith("TMT")) {
            newName = "TMT_" + oldName;
          }

          if (newName && newName !== oldName) {
            try {
              await emoji.setName(newName);
              updated.push({ oldName, newName });
            } catch (err) {
              console.error(`Emoji ${oldName} güncellenirken hata:`, err);
              failed.push({ name: oldName, error: err.message || "Bilinmeyen hata" });
            }
          } else {
            skippedCount++;
          }
        }

        let replyText = `**Emoji Güncelleme Sonucu (Sunucu: ${guild.name}):**\n\n`;
        replyText += `✅ **Güncellenen Emojiler (${updated.length}):**\n`;
        if (updated.length > 0) {
          updated.forEach(item => {
            replyText += `- \`${item.oldName}\` ➡️ \`${item.newName}\`\n`;
          });
        } else {
          replyText += `Hiçbir emoji güncellenmedi.\n`;
        }

        replyText += `\n⏭️ **Değişiklik Yapılmayanlar (Zaten TMT ile başlayanlar vb.):** ${skippedCount} adet\n`;

        if (failed.length > 0) {
          replyText += `\n❌ **Başarısız Olanlar (${failed.length}):**\n`;
          failed.forEach(item => {
            replyText += `- \`${item.name}\`: ${item.error}\n`;
          });
        }

        if (replyText.length > 2000) {
          const chunks = replyText.match(/[\s\S]{1,1999}/g) || [];
          await statusMsg.edit(chunks[0]);
          for (let i = 1; i < chunks.length; i++) {
            await message.reply(chunks[i]);
          }
        } else {
          await statusMsg.edit(replyText);
        }

      } catch (err) {
        console.error("Emoji listesi çekilirken hata:", err);
        await statusMsg.edit(`❌ Emojiler güncellenirken genel bir hata oluştu: ${err.message}`);
      }
    }

    if (message.content === "!ekorolsync") {
      const { PermissionFlagsBits } = require('discord.js');
      if (!message.member.permissions.has(PermissionFlagsBits.ManageRoles) && !message.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return message.reply("❌ Bu komutu kullanmak için `Rolleri Yönet` veya `Yönetici` yetkisine sahip olmalısınız.");
      }

      const statusMsg = await message.reply("🔄 EkoYıldız Rol Senkronizasyonu başlatıldı. Üyeler ve DB taranıyor...");

      try {
        const guild = message.guild;
        // Fetch all members
        const members = await guild.members.fetch();

        const StaffProgress = require('../../models/StaffProgress');
        const FrogLevel = require('../../models/FrogLevel');
        const { ROLES } = require('../services/staffSystem');
        const staffAutomation = require('../services/staffAutomation');
        const frogLevel = require('../services/frogLevel');

        let syncedCount = 0;
        let staffCount = 0;
        let levelCount = 0;

        for (const [memberId, member] of members.entries()) {
          if (member.user.bot) continue;

          let updated = false;

          // 1. Staff System Sync
          const progress = await StaffProgress.findOne({ userId: memberId });
          if (progress && progress.level && progress.status === 'active') {
            const roleId = ROLES[progress.level];
            if (roleId) {
              if (!member.roles.cache.has(roleId)) {
                await member.roles.add(roleId, "EkoRolSync: Staff Seviye Kurtarma").catch(() => { });
              }
              // Also run main guild roles sync
              await staffAutomation.syncMainGuildRoles(client, memberId).catch(() => { });
              staffCount++;
              updated = true;
            }
          }

          // 2. Frog Level (Dinazor/Penguen) System Sync
          const frog = await FrogLevel.findOne({ userId: memberId, guildId: guild.id });
          if (frog && frog.level !== undefined) {
            await frogLevel.syncRolesFromLevel(member, frog.level, client).catch(() => { });
            levelCount++;
            updated = true;
          }

          if (updated) {
            syncedCount++;
          }
        }

        await statusMsg.edit(`✅ **Senkronizasyon Başarıyla Tamamlandı!**\n\n👥 **Taranan Toplam Üye:** ${members.size}\n🔄 **Rolleri Güncellenen / Senkronize Edilen Üye:** ${syncedCount}\n👔 **Personel Rolü Verilenler:** ${staffCount}\n🦖 **Dinazor/Penguen Rolü Verilenler:** ${levelCount}`);
      } catch (err) {
        console.error("EkoRolSync hatası:", err);
        await statusMsg.edit(`❌ Senkronizasyon sırasında hata oluştu: ${err.message}`);
      }
    }

    // ── !birimalimi komut: Birim alımı başlat (admin only) ──────────────────
    if (message.content.toLowerCase().startsWith("!birimalimi")) {
      const { PermissionFlagsBits } = require('discord.js');
      if (!message.member.permissions.has(PermissionFlagsBits.Administrator) &&
        !message.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
        return message.reply("❌ Bu komutu kullanmak için `Yönetici` yetkisine sahip olmalısınız.");
      }

      // Parse the command: !birimalimi [birim]
      const args = message.content.toLowerCase().split(/\s+/).slice(1);
      const birimArg = args[0]?.toUpperCase();

      // Validate birim
      const validBirims = ['BAN_BIRIMI', 'SES_BIRIMI', 'SOHBET_BIRIMI', 'BAN', 'SES', 'SOHBET'];

      if (!birimArg || !validBirims.includes(birimArg)) {
        const helpText = `ℹ️ **!birimalimi Kullanım**\n\n` +
          `**Format:** \`!birimalimi [birim]\`\n\n` +
          `**Geçerli Birimler:**\n` +
          `\`!birimalimi ban\` - Ban Birimi alımı\n` +
          `\`!birimalimi ses\` - Ses Birimi alımı\n` +
          `\`!birimalimi sohbet\` - Sohbet Birimi alımı\n\n` +
          `Birim alım duyurusu belirtilen kanala gönderilecektir.`;
        return message.reply(helpText);
      }

      // Map short names to full names
      const birimMap = {
        'BAN': 'BAN_BIRIMI',
        'SES': 'SES_BIRIMI',
        'SOHBET': 'SOHBET_BIRIMI'
      };

      const birimKey = birimArg.length === 3 ? birimMap[birimArg] : birimArg;

      try {
        message.react('⏳'); // Loading reaction

        // Use the existing startBirimAlimi function
        const { startBirimAlimi } = require('../services/unitService');
        await startBirimAlimi(message, message.client, birimKey);

        message.reactions.removeAll();
      } catch (err) {
        console.error('[!birimalimi] Error:', err.message);
        message.reply(`❌ Birim alımı başlatılırken hata oluştu: ${err.message}`);
      }
    }

    // ────────────────────────────────────────────────────────────────────────

    if (message.content.startsWith("!rollerveizinleri")) {
      const { PermissionFlagsBits } = require('discord.js');
      if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return message.reply("❌ Bu komutu kullanmak için `Yönetici` yetkisine sahip olmalısınız.");
      }

      const lines = message.content.split("\n");
      if (lines.length <= 1 || (lines.length === 2 && !lines[1].trim())) {
        let helpText = `ℹ️ **!rollerveizinleri Kullanım Rehberi**\n`;
        helpText += `Bu komut, sunucudaki rollerin yetkilerini toplu olarak güncellemenizi sağlar.\n\n`;
        helpText += `**Format:**\n`;
        helpText += `\`\`\`\n`;
        helpText += `!rollerveizinleri\n`;
        helpText += `[rol_id] [true/false/ac/kapat] [yetki_ismi1] [yetki_ismi2] ...\n`;
        helpText += `\`\`\`\n\n`;
        helpText += `*Eğer true/false belirtilmezse varsayılan olarak yetkiler açılır (true).* \n\n`;
        helpText += `**Örnekler:**\n`;
        helpText += `- \`1518692395774906648 true tepkiler mesajgonder\`\n`;
        helpText += `- \`1518692395774906648 false yonetici\`\n`;
        helpText += `- \`1518692395774906648 baglan konus\` (Varsayılan olarak true)\n\n`;
        helpText += `**Popüler Yetki İsimleri:**\n`;
        helpText += `- \`yonetici\` / \`admin\`\n`;
        helpText += `- \`rolleriyonet\` / \`rol\`\n`;
        helpText += `- \`kanallariyonet\` / \`kanal\`\n`;
        helpText += `- \`sunucuyuyonet\`\n`;
        helpText += `- \`goruntule\` / \`oku\` (Kanalları Görüntüle)\n`;
        helpText += `- \`mesajgonder\` / \`mesaj\` / \`yaz\`\n`;
        helpText += `- \`mesajlariyonet\`\n`;
        helpText += `- \`linkpaylas\` / \`link\`\n`;
        helpText += `- \`dosyagonder\` / \`dosya\`\n`;
        helpText += `- \`tepkiler\` / \`tepki\`\n`;
        helpText += `- \`gecmisigor\`\n`;
        helpText += `- \`baglan\` / \`ses\`\n`;
        helpText += `- \`konus\`\n`;
        helpText += `- \`sustur\` / \`mute\`\n`;
        helpText += `- \`sagirlastir\`\n`;
        helpText += `- \`tasi\`\n`;
        helpText += `- \`yayin\` / \`ekran\`\n`;
        helpText += `- \`zamanasimi\` / \`susturma\` / \`timeout\`\n`;
        helpText += `- \`uygulamakomutlari\`\n`;
        return message.reply(helpText);
      }

      const permissionMap = {
        "yonetici": "Administrator",
        "admin": "Administrator",
        "administrator": "Administrator",
        "rolleriyonet": "ManageRoles",
        "manageroles": "ManageRoles",
        "rol": "ManageRoles",
        "roller": "ManageRoles",
        "kanallariyonet": "ManageChannels",
        "managechannels": "ManageChannels",
        "kanal": "ManageChannels",
        "kanallar": "ManageChannels",
        "sunucuyuyonet": "ManageGuild",
        "manageguild": "ManageGuild",
        "sunucu": "ManageGuild",
        "uyeleriat": "KickMembers",
        "kickmembers": "KickMembers",
        "kick": "KickMembers",
        "uyeleriyasakla": "BanMembers",
        "banmembers": "BanMembers",
        "ban": "BanMembers",
        "denetimkaydi": "ViewAuditLog",
        "viewauditlog": "ViewAuditLog",
        "denetim": "ViewAuditLog",
        "goruntule": "ViewChannel",
        "viewchannel": "ViewChannel",
        "oku": "ViewChannel",
        "mesajgonder": "SendMessages",
        "sendmessages": "SendMessages",
        "mesaj": "SendMessages",
        "yaz": "SendMessages",
        "mesajlariyonet": "ManageMessages",
        "managemessages": "ManageMessages",
        "linkpaylas": "EmbedLinks",
        "embedlinks": "EmbedLinks",
        "link": "EmbedLinks",
        "baglanti": "EmbedLinks",
        "dosyagonder": "AttachFiles",
        "attachfiles": "AttachFiles",
        "dosya": "AttachFiles",
        "tepkiler": "AddReactions",
        "tepki": "AddReactions",
        "addreactions": "AddReactions",
        "tepkiekle": "AddReactions",
        "hariciemoji": "UseExternalEmojis",
        "useexternalemojis": "UseExternalEmojis",
        "disemoji": "UseExternalEmojis",
        "herkesebahset": "MentionEveryone",
        "mentioneveryone": "MentionEveryone",
        "everyone": "MentionEveryone",
        "etiket": "MentionEveryone",
        "gecmisigor": "ReadMessageHistory",
        "readmessagehistory": "ReadMessageHistory",
        "gecmis": "ReadMessageHistory",
        "baglan": "Connect",
        "connect": "Connect",
        "ses": "Connect",
        "konus": "Speak",
        "speak": "Speak",
        "sustur": "MuteMembers",
        "mutemembers": "MuteMembers",
        "mute": "MuteMembers",
        "sagirlastir": "DeafenMembers",
        "deafenmembers": "DeafenMembers",
        "sagir": "DeafenMembers",
        "tasi": "MoveMembers",
        "movemembers": "MoveMembers",
        "tasima": "MoveMembers",
        "sesaktifligi": "UseVAD",
        "usevad": "UseVAD",
        "yayin": "Stream",
        "stream": "Stream",
        "ekran": "Stream",
        "video": "Stream",
        "etkinlik": "UseEmbeddedActivities",
        "useembeddedactivities": "UseEmbeddedActivities",
        "etkinlikler": "UseEmbeddedActivities",
        "zamanasimi": "ModerateMembers",
        "timeout": "ModerateMembers",
        "moderatemembers": "ModerateMembers",
        "susturma": "ModerateMembers",
        "uygulamakomutlari": "UseApplicationCommands",
        "useapplicationcommands": "UseApplicationCommands",
        "komut": "UseApplicationCommands",
        "egikcizgi": "UseApplicationCommands",
        "davet": "CreateInstantInvite",
        "createinstantinvite": "CreateInstantInvite",
        "davetolustur": "CreateInstantInvite",
        "addegistir": "ChangeNickname",
        "changenickname": "ChangeNickname",
        "adlariyonet": "ManageNicknames",
        "managenicknames": "ManageNicknames",
        "webhooksyonet": "ManageWebhooks",
        "managewebhooks": "ManageWebhooks",
        "webhook": "ManageWebhooks",
        "emojiyonet": "ManageEmojisAndStickers",
        "manageemojisandstickers": "ManageEmojisAndStickers",
        "ifadeleriyonet": "ManageEmojisAndStickers",
        "konusmakiciniste": "RequestToSpeak",
        "requesttospeak": "RequestToSpeak",
        "etkinlikleriyonet": "ManageEvents",
        "manageevents": "ManageEvents",
        "basliklariyonet": "ManageThreads",
        "managethreads": "ManageThreads",
        "genelbasliklar": "CreatePublicThreads",
        "createpublicthreads": "CreatePublicThreads",
        "ozelbasliklar": "CreatePrivateThreads",
        "createprivatethreads": "CreatePrivateThreads",
        "hariciifadeler": "UseExternalStickers",
        "useexternalstickers": "UseExternalStickers",
        "basliklardamesaj": "SendMessagesInThreads",
        "sendmessagesinthreads": "SendMessagesInThreads",
        "sespaneli": "UseSoundboard",
        "usesoundboard": "UseSoundboard",
        "haricisesler": "UseExternalSounds",
        "useexternalsounds": "UseExternalSounds",
        "seslimesaj": "SendVoiceMessages",
        "sendvoicemessages": "SendVoiceMessages"
      };

      function normalizeStr(str) {
        if (!str) return "";
        return str.toLowerCase()
          .replace(/ı/g, 'i')
          .replace(/ğ/g, 'g')
          .replace(/ü/g, 'u')
          .replace(/ş/g, 's')
          .replace(/ö/g, 'o')
          .replace(/ç/g, 'c')
          .replace(/[^a-z0-9]/g, '');
      }

      const results = [];
      const statusMsg = await message.reply("🔄 Rol yetkileri güncelleniyor, lütfen bekleyin...");

      for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;

        const tokens = line.split(/[\s,]+/);
        const roleId = tokens[0];

        if (!/^\d{17,20}$/.test(roleId)) {
          results.push(`⚠️ Satır ${i + 1}: Geçersiz rol ID formatı (\`${roleId}\`)`);
          continue;
        }

        let role = message.guild.roles.cache.get(roleId);
        if (!role) {
          try {
            role = await message.guild.roles.fetch(roleId);
          } catch (_) { }
        }

        if (!role) {
          results.push(`❌ Rol Bulunamadı: \`${roleId}\``);
          continue;
        }

        if (role.name === "@everyone") {
          results.push(`⚠️ @everyone rolü bu komutla değiştirilemez: \`${roleId}\``);
          continue;
        }

        let value = true;
        let permTokens = [];

        if (tokens.length > 1) {
          const normSecond = normalizeStr(tokens[1]);
          const isTrueKeywords = ["true", "ac", "aktif", "ver", "evet", "1"];
          const isFalseKeywords = ["false", "kapat", "deaktif", "al", "hayir", "yok", "0"];

          if (isTrueKeywords.includes(normSecond)) {
            value = true;
            permTokens = tokens.slice(2);
          } else if (isFalseKeywords.includes(normSecond)) {
            value = false;
            permTokens = tokens.slice(2);
          } else {
            value = true;
            permTokens = tokens.slice(1);
          }
        }

        if (permTokens.length === 0) {
          results.push(`⚠️ Rol **${role.name}** (${role.id}): Güncellenecek yetki belirtilmemiş.`);
          continue;
        }

        const resolvedBits = [];
        const unrecognized = [];

        for (const pt of permTokens) {
          const normPt = normalizeStr(pt);
          const mappedKey = permissionMap[normPt];

          if (mappedKey && PermissionFlagsBits[mappedKey] !== undefined) {
            resolvedBits.push(PermissionFlagsBits[mappedKey]);
          } else {
            const directKey = Object.keys(PermissionFlagsBits).find(
              k => k.toLowerCase() === pt.toLowerCase() || normalizeStr(k) === normPt
            );
            if (directKey) {
              resolvedBits.push(PermissionFlagsBits[directKey]);
            } else {
              unrecognized.push(pt);
            }
          }
        }

        if (resolvedBits.length === 0) {
          results.push(`❌ Rol **${role.name}** (${role.id}): Geçerli yetki ismi bulunamadı. (Girilenler: \`${permTokens.join(", ")}\`)`);
          continue;
        }

        try {
          if (message.guild.members.me.roles.highest.comparePositionTo(role) <= 0) {
            results.push(`❌ Rol **${role.name}** (${role.id}): Botun yetki sırası bu rolden düşüktür.`);
            continue;
          }

          let currentPermissions = role.permissions;
          if (value) {
            currentPermissions = currentPermissions.add(resolvedBits);
          } else {
            currentPermissions = currentPermissions.remove(resolvedBits);
          }

          await role.setPermissions(currentPermissions, `Yetkili: ${message.author.tag} tarafından güncellendi.`);

          const actionText = value ? "Açıldı (true)" : "Kapatıldı (false)";
          const successPerms = permTokens.filter(pt => !unrecognized.includes(pt)).join(", ");
          let logMsg = `✅ **${role.name}** (${role.id}): Yetkiler ${actionText} -> \`${successPerms}\``;
          if (unrecognized.length > 0) {
            logMsg += ` (Tanınmayanlar atlandı: \`${unrecognized.join(", ")}\`)`;
          }
          results.push(logMsg);
        } catch (err) {
          console.error(`Rol ${roleId} güncellenirken hata:`, err);
          results.push(`❌ Rol **${role.name}** (${role.id}) güncellenirken hata: ${err.message}`);
        }
      }

      let replyText = `**Rol Yetki Güncelleme Sonuçları:**\n\n` + results.join("\n");
      if (replyText.length > 2000) {
        const chunks = replyText.match(/[\s\S]{1,1999}/g) || [];
        await statusMsg.edit(chunks[0]);
        for (let i = 1; i < chunks.length; i++) {
          await message.reply(chunks[i]);
        }
      } else {
        await statusMsg.edit(replyText);
      }
    }

    if (message.content === "!modkanallariniolustur" || message.content === "!modkanallariolustur") {
      const { PermissionFlagsBits } = require('discord.js');
      if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return message.reply("❌ Bu komutu kullanmak için `Yönetici` yetkisine sahip olmalısınız.");
      }

      const statusMsg = await message.reply("🔄 Moderatör özel log kanalları taranıyor ve oluşturuluyor, lütfen bekleyin...");
      try {
        const { createAllModChannels } = require("../services/modChannelService");
        const results = await createAllModChannels(client);
        await statusMsg.edit(`✅ **Moderatör Kanalları Güncellemesi Tamamlandı!**\n\n- Başarıyla oluşturulan/doğrulanan: **${results.success}** adet kanal\n- Başarısız olan: **${results.failed}** adet kanal`);
      } catch (err) {
        console.error("Mod kanalları oluşturma komut hatası:", err);
        await statusMsg.edit(`❌ Tarama ve kanal oluşturma sırasında bir hata oluştu: ${err.message}`);
      }
    }

    if (message.content === "!muttefikkurulum" || message.content === "!müttefikkurulum" || message.content === "!alliedsetup") {
      const { PermissionFlagsBits } = require('discord.js');
      const { ALLIED_GUILD_ID } = require("../../config");

      if (message.guild?.id !== ALLIED_GUILD_ID) {
        return message.reply("❌ Bu komut sadece **Müttefik Orduları** sunucusunda kullanılabilir.");
      }

      if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return message.reply("❌ Bu komutu kullanmak için `Yönetici` yetkisine sahip olmalısınız.");
      }

      const statusMsg = await message.reply("🔄 Müttefik Orduları sunucusunun butonları ve menüleri kuruluyor/yenileniyor, lütfen bekleyin...");

      try {
        const { ensureAlliedVerifyHelpMessage, ensureAlliedSupportMessage } = require("../services/alliedRoleSyncService");
        const { ensureAlliedRobloxMenu } = require("../services/robloxGroupManager");

        const verifyResult = await ensureAlliedVerifyHelpMessage(client, true);
        const supportResult = await ensureAlliedSupportMessage(client, true);
        const robloxResult = await ensureAlliedRobloxMenu(client, true);

        let responseText = "✅ **Müttefik Orduları Kurulumu Tamamlandı!**\n\n";
        responseText += `${verifyResult ? "✅" : "❌"} **Doğrulama Yardım Mesajı:** ${verifyResult ? "Başarılı" : "Başarısız"}\n`;
        responseText += `${supportResult ? "✅" : "❌"} **Destek Menüsü Mesajı:** ${supportResult ? "Başarılı" : "Başarısız"}\n`;
        responseText += `${robloxResult ? "✅" : "❌"} **Roblox Grup Yönetim Menüsü:** ${robloxResult ? "Başarılı" : "Başarısız"}\n`;

        await statusMsg.edit(responseText);
      } catch (err) {
        console.error("Müttefik kurulum hatası:", err);
        await statusMsg.edit(`❌ Kurulum sırasında bir hata oluştu: ${err.message}`);
      }
    }
  });

  // ── Bot sunucuya eklendi — Otomatik setup ───────────────────────────────────
  client.on("guildCreate", async (guild) => {
    try {
      const { isGuildAuthorized } = require("../services/guildAuthService");
      const authorized = await isGuildAuthorized(guild);
      if (!authorized) return;

      console.log(`[guildCreate] 🤖 Bot ${guild.name} (${guild.id}) sunucusuna eklendi. Setup başlatılıyor...`);

      // ready event'inde yapılan tüm setup fonksiyonlarını çağır
      const { ensureVerifyHelpMessage } = require("../services/verifyHelpMessage");
      const { ensureVoicePanelMessage } = require("../services/voicePanelMessage");
      const { ensureTMTVerifyHelpMessage } = require("../services/tmtVerifyHelpMessage");
      const { ensureTMTSupportMessage } = require("../services/tmtSupportMessage");
      const { ensureEkoSupportMessage } = require("../services/ekoSupportMessage");
      const { ensureTMTRules } = require("../services/ensureTMTRules");
      const { ensureAdminPanels } = require("../services/panelManager");

      // Sunucuya uygun setup'ları çağır
      const { TARGET_GUILD_ID, TMT_GUILD_ID, GUILD2_ID, ALLIED_GUILD_ID } = require("../../config");

      if (guild.id === TARGET_GUILD_ID) {
        await ensureVerifyHelpMessage(client);
        await ensureVoicePanelMessage(client);
      } else if (guild.id === TMT_GUILD_ID) {
        await ensureTMTVerifyHelpMessage(client);
        await ensureTMTSupportMessage(client);
        await ensureTMTRules(client);
        await ensureVoicePanelMessage(client);
      } else if (guild.id === GUILD2_ID) {
        await ensureEkoSupportMessage(client);
        await ensureVoicePanelMessage(client);
      } else if (guild.id === ALLIED_GUILD_ID) {
        const { ensureAlliedVerifyHelpMessage, ensureAlliedSupportMessage } = require("../services/alliedRoleSyncService");
        await ensureAlliedVerifyHelpMessage(client);
        await ensureAlliedSupportMessage(client);
      }

      // Tüm sunuculara common setup'ları yap
      await ensureAdminPanels(client);

      console.log(`[guildCreate] ✅ ${guild.name} (${guild.id}) setup tamamlandı`);
    } catch (err) {
      console.error(`[guildCreate] Setup hatası (${guild.name}):`, err.message);
    }
  });

  client.on("interactionCreate", async (interaction) => {
    const receivedAt = Date.now(); // emniyet ağı süresi, sahiplenme beklemesi dahil buradan sayılır
    // ── Modal açan kritik TMT butonları: HER ŞEYDEN ÖNCE aç (Discord form için 3 sn tanır; DB beklenmez).
    // İki bot örneği aynı anda denerse ikincisinin hatası (40060/10062) sessizce yok sayılır.
    if (interaction.isButton() && interaction.customId === "tmt_transfer_open") {
      return require("../services/tmtTransferService").showTransferModal(interaction)
        .catch(err => {
          if (err?.code === 40060 || err?.code === 10062) return;
          console.error("[TMTTransfer] form açılamadı:", err?.code, err?.message);
        });
    }
    if (interaction.isButton() && interaction.customId.startsWith("tmtx_b_v05fb")) {
      return require("../services/tmtSystem").handleComponent(interaction)
        .catch(err => {
          if (err?.code === 40060 || err?.code === 10062) return;
          console.error("[TMTV05FB] form açılamadı:", err?.code, err?.message);
        });
    }
    if (interaction.isButton() && (interaction.customId.startsWith("tmt_tr_accept_") || interaction.customId.startsWith("tmt_tr_reject_"))) {
      return require("../services/tmtTransferFlowService").handleButton(interaction)
        .catch(err => {
          if (err?.code === 40060 || err?.code === 10062) return;
          console.error("[TMTTransfer] karar formu açılamadı:", err?.code, err?.message);
        });
    }

    // Aynı token'la ikinci bir süreç (VDS + Render) açıksa etkileşimi yalnızca biri işlesin
    const { claimInteraction } = require("../services/interactionClaimService");
    if (!(await claimInteraction(interaction))) return;

    // ── Tüm TMT tmtx_* buton/formları: DB OHAL zincirine girmeden anında işle (3 sn timeout önleme) ──
    if ((interaction.isButton() || interaction.isModalSubmit()) && interaction.customId?.startsWith("tmtx_")) {
      return require("../services/tmtSystem").handleComponent(interaction)
        .catch(err => {
          if (err?.code === 40060 || err?.code === 10062) return;
          console.error("[TMTSystem]", interaction.customId, err?.code, err?.message);
        });
    }

    global.lastInteraction = interaction;

    // Uzun kontrol zincirine girmeden hemen onayla: destek/transfer formları ve kendi gizli yanıtını
    // veren butonlar. Hepsi zaten gizli "düşünüyor" yanıtını düzenleyerek sonuç gösterir.
    const { needsInstantAck, isTicketCloseButton } = require("../services/instantAck");

    // Ticket kapatma formu: 3 sn dolmadan aç (yetki kontrolü işleyicinin içinde). Karantina/OHAL varsa normal zincir işler.
    if (isTicketCloseButton(interaction) && !global.SPAM_STOPPED && !global.__ohalStatusCache?.get(interaction.guildId)?.val) {
      return handleButtonInteraction(interaction).catch(async err => {
        console.error("[TicketClose]", interaction.customId, `${Date.now() - receivedAt}ms`, err?.code, err?.message);
        if (err?.code === 10062 || err?.code === 40060) return;
        await interaction.reply({ content: "❌ Kapatma formu açılamadı, lütfen butona tekrar basın.", ephemeral: true }).catch(() => {});
      });
    }

    if (needsInstantAck(interaction)) {
      await interaction.deferReply({ flags: 64 }).catch(err => {
        console.warn(`[InstantAck] ${interaction.customId} (${Date.now() - receivedAt}ms):`, err?.code || err?.message);
      });
    }

    // Transfer yetkilisi butonları ve formları (Kabul / Red / Rütbe Verildi)
    if ((interaction.isButton() || interaction.isModalSubmit()) && interaction.customId.startsWith("tmt_tr_")) {
      const flow = require("../services/tmtTransferFlowService");
      return (interaction.isButton() ? flow.handleButton(interaction) : flow.handleModal(interaction)).catch(async err => {
        console.error("[TMTTransfer]", interaction.customId, err?.code, err?.message);
        if (err?.code === 10062 || err?.code === 40060) return;
        const msg = { content: "❌ İşlem tamamlanamadı, lütfen tekrar dene." };
        await (interaction.deferred || interaction.replied ? interaction.followUp({ ...msg, ephemeral: true }) : interaction.reply({ ...msg, ephemeral: true })).catch(() => {});
      });
    }

    // Web destek talebi mod dönüştürme (DM'de gelir, sunucu ara katmanlarına uğramaz)
    if (interaction.isButton() && interaction.customId.startsWith("wtb_mode:")) {
      return require("../services/webTicketBridge").handleModeButton(interaction)
        .catch(err => console.error("[webTicketBridge] mod butonu:", err.message));
    }

    // TMT göç DM'i: "Katıldıktan Sonra Rolümü Geri Al" (DM'de gelir)
    if (interaction.isButton() && interaction.customId === "tmt_goc_rol_geri") {
      return require("../services/tmtMigrationDmService").handleRoleRestoreButton(interaction)
        .catch(err => console.error("[TMTGoc] rol butonu:", err?.message));
    }

    if (interaction.isButton() && interaction.customId.startsWith("tmtlogin_")) {
      return require("../../server/services/tmtAltLogin").handleButton(interaction)
        .catch(err => console.error("[TMTAltLogin] buton:", err.message));
    }

    // /update, /verify: rol güncelleme en sık kullanılan komut; uzun kontrol zincirine girmeden hemen işle
    // (runSyncForMember ilk iş olarak deferReply yapar).
    // Ticket kapat / personel çağır / bilgi butonları: sıranın EN BAŞINDA işlenir (form 3 sn içinde açılmalı).
    if (interaction.isButton() && /^ticket_(user_close|staff_call|owner_info)_/.test(interaction.customId)) {
      return require("./buttonHandler").handleTicketUserPanelAction(interaction).catch(err => {
        if (err?.code === 10062 || err?.code === 40060) return;
        console.error("[TicketPanel] erken yönlendirme hatası:", err?.message || err);
      });
    }
    if (interaction.isChatInputCommand() && ["update", "verify", "debug-update"].includes(interaction.commandName)) {
      const rh = require("./roleHandler");
      const fn = interaction.commandName === "verify" ? rh.handleVerify
        : interaction.commandName === "debug-update" ? rh.handleDebugUpdate : rh.handleUpdate;
      return fn(interaction).catch(err => {
        if (err?.code === 10062 || err?.code === 40060) return;
        console.error(`[RoleSync] /${interaction.commandName}:`, err?.message);
        const msg = { content: `❌ Bir hata oluştu: ${err?.message || err}` };
        (interaction.deferred || interaction.replied ? interaction.editReply(msg) : interaction.reply({ ...msg, ephemeral: true })).catch(() => {});
      });
    }

    // Roblox grup yönetimi (YK alımı, rütbe değiştir vb.): form açan butonlar 3 sn içinde yanıt
    // vermeli; aşağıdaki uzun kontrol zincirine girmeden hemen işle.
    if (
      (interaction.isStringSelectMenu() && (interaction.customId === "roblox_group_select" || interaction.customId === "rbx_sel_verify_method" || interaction.customId.startsWith("roblox_rank_select"))) ||
      (interaction.isButton() && interaction.customId.startsWith("rbx_btn_")) ||
      (interaction.isModalSubmit() && interaction.customId.startsWith("rbx_mod_"))
    ) {
      return handleRobloxInteractions(interaction).catch(err => {
        if (err?.code === 10062 || err?.code === 40060) return;
        console.error("[RobloxInteraction]", err?.message);
      });
    }

    if (interaction.isButton() && interaction.customId.startsWith("ekoforum_")) {
      const { handleInteraction } = require("../services/ekoForumAdService");
      return handleInteraction(interaction).catch(err => console.error("[EkoForumAd] interaction:", err.message));
    }

    // ── 1.8s AUTO-DEFERRAL SAFETY NET (DISCORD TIMEOUT ENGELLEYİCİ) ──
    let deferTimer = null;
    // Form (modal) gönderimleri: 2 sn içinde yanıt yoksa gizli "düşünüyor" ile beklet; işleyicinin
    // sonraki reply/update çağrıları yukarıdaki yama sayesinde editReply'a dönüşür.
    let modalDeferTimer = null;
    if (interaction.isModalSubmit()) {
      modalDeferTimer = setTimeout(() => {
        if (interaction.deferred || interaction.replied || interaction._ackInFlight) return;
        interaction._deferPromise = interaction.deferReply({ flags: 64 }).catch(() => {});
        interaction._deferPromise.then(() => { interaction._deferSettled = true; });
      }, Math.max(0, 1500 - (Date.now() - receivedAt)));
      modalDeferTimer.unref?.();
    }
    if (interaction.isRepliable() && !interaction.isModalSubmit()) {
      deferTimer = setTimeout(async () => {
        try {
          if (!interaction.deferred && !interaction.replied && !interaction._ackInFlight) {
            const customId = interaction.customId || '';
            const opensModal = customId.includes('_modal_') ||
                               customId.endsWith('_modal') ||
                               customId.startsWith('robloxland_staff_apply') ||
                               customId.startsWith('robloxland_staffmgmt_') ||
                               customId.startsWith('robloxland_forum_rename_') ||
                               customId.startsWith('robloxland_forum_kick_') ||
                               customId.startsWith('robloxland_order_') ||
                               customId.startsWith('robloxland_ticket_') ||
                               customId.startsWith('robloxland_scam_') ||
                               customId.startsWith('robloxland_dev_') ||
                               customId.startsWith('rl_start_dev_') ||
                               customId.startsWith('rl_dev_verify_') ||
                               customId.startsWith('tv_modal_') ||
                               customId.startsWith('rbx_btn_changerank_') ||
                               customId.startsWith('rbx_btn_manual_') ||
                               customId === 'rbx_btn_tmt_yk_alimi' ||
                               customId.startsWith('confession_btn_') ||
                               customId.startsWith('confession_tip_') ||
                               customId.startsWith('confession_thread_reply_') ||
                               customId === 'rename' || customId === 'user_limit' ||
                               customId === 'bitrate' || customId === 'region' ||
                               customId === 'ban_user' || customId === 'unban_user' ||
                               customId === 'whitelist' || customId === 'kick_user' || customId === 'transfer' ||
                               customId === 'tmt_transfer_open' || customId === 'tmt_support_category' ||
                               customId.startsWith('ticket_user_close_') ||
                               customId.startsWith('close_ticket_') ||
                               customId.startsWith('reklam_close_') ||
                               customId.startsWith('ticket_add_note_') ||
                               customId.startsWith('rate_ticket_') ||
                               customId.startsWith('tmt_tr_') ||
                               customId.startsWith('tmtx_b_v05fb') ||
                               customId.startsWith('tmtx_m_');
            
            if (!opensModal) {
              // Kendi gizli (ephemeral) yanıtını veren butonlar: deferUpdate panel mesajının üstüne yazdırır.
              const EPHEMERAL_REPLY_BUTTONS = new Set(['verify_button', 'authorize_button']);
              const isEphemeralReplyBtn = EPHEMERAL_REPLY_BUTTONS.has(customId) ||
                customId.startsWith('ticket_staff_panel_') ||
                customId.startsWith('guild_support_account_status') ||
                customId.startsWith('ticket_user_info_') ||
                customId.startsWith('claim_ticket_') ||
                customId.startsWith('tmtx_b_');
              if (interaction.isButton() && isEphemeralReplyBtn) {
                interaction._deferPromise = interaction.deferReply({ flags: 64 }).catch(() => {}); // 64 = Ephemeral
                await interaction._deferPromise;
                interaction._deferSettled = true;
              } else if (interaction.isButton() || interaction.isStringSelectMenu() || interaction.isUserSelectMenu() || interaction.isRoleSelectMenu() || interaction.isChannelSelectMenu()) {
                interaction._deferPromise = interaction.deferUpdate().catch(async () => {
                  return interaction.deferReply({ ephemeral: true }).catch(() => {});
                });
                await interaction._deferPromise;
                interaction._deferSettled = true;
              } else if (interaction.isCommand() && interaction.commandName !== 'hata-sihirbazi' && interaction.commandName !== 'kurallar-kabul') {
                interaction._deferPromise = interaction.deferReply({ ephemeral: true }).catch(() => {});
                await interaction._deferPromise;
              }
            }
          }
        } catch (_) {}
      }, Math.max(0, 1500 - (Date.now() - receivedAt)));
    }

    try {
      // OHAL durumunu 30sn önbellekte tut; normal çalışmada her etkileşimde DB'ye gitme (3sn Discord timeout'unu önler)
      if (!global.__ohalStatusCache) global.__ohalStatusCache = new Map();
      let isOhalActive = false;
      if (interaction.guildId) {
        const cached = global.__ohalStatusCache.get(interaction.guildId);
        if (cached && cached.exp > Date.now()) {
          isOhalActive = cached.val;
        } else {
          const ServerConfig = require("../../models/ServerConfig");
          const sConf = await Promise.race([
            ServerConfig.findOne({ guildId: interaction.guildId }).catch(() => null),
            new Promise((r) => setTimeout(() => r(null), 700))
          ]);
          isOhalActive = Boolean(sConf && sConf.isOhalActive);
          global.__ohalStatusCache.set(interaction.guildId, { val: isOhalActive, exp: Date.now() + 30000 });
        }
      }

      if (global.SPAM_STOPPED || isOhalActive) {
        const StaffProgress = require("../../models/StaffProgress");
        const p = await StaffProgress.findOne({ userId: interaction.user.id }).catch(() => null);

        // 1. Karantina (Self-Shutdown) Kontrolü
        if (global.SPAM_STOPPED) {
          const isLevel4 = p && p.level >= 6;
          if (!isLevel4) {
            if (interaction.isRepliable()) {
              return interaction.reply({
                content: "🚨 **SİSTEM KANALLARI GÜVENLİK KARANTİNASI ALTINDADIR (Self-Shutdown)!** Tüm yetki komutları ve işlemleri askıya alınmıştır. Lütfen üst yönetimin talimatlarını bekleyiniz.",
                ephemeral: true
              }).catch(() => { });
            }
            return;
          }
        }

        // 2. OHAL (Olağanüstü Hal) Kontrolü
        if (isOhalActive) {
          const isLevel3 = p && p.level >= 3;
          if (!isLevel3 && (interaction.isCommand() || interaction.isButton() || interaction.isStringSelectMenu())) {
            if (interaction.customId !== 'staff_accept_nightshift') {
              if (interaction.isRepliable()) {
                return interaction.reply({
                  content: "⚠️ **Sunucuda Olağanüstü Hal (OHAL) / Kriz Vardiyası Etkindir!** Standart yetki komutları geçici olarak kilitlenmiştir. Sadece yönetim komutları aktiftir.",
                  ephemeral: true
                }).catch(() => { });
              }
              return;
            }
          }
        }
      }
    } catch (_) { }

    // ── BAKIM MODU ENGELLEYİCİ KONTROL ──
    const fs = require("fs");
    const path = require("path");
    let isMaintenance = false;
    try {
      const maintPath = path.join(__dirname, "../../maintenance.json");
      if (fs.existsSync(maintPath)) {
        const data = JSON.parse(fs.readFileSync(maintPath, "utf8"));
        isMaintenance = !!data.active;
      }
    } catch (_) { }

    if (isMaintenance) {
      const { ADMIN_IDS } = require("../../config");
      const { PermissionFlagsBits, EmbedBuilder } = require("discord.js");
      const isDev = ADMIN_IDS.includes(interaction.user.id) ||
        interaction.member?.permissions?.has(PermissionFlagsBits.Administrator);
      if (!isDev) {
        const maintenanceEmbed = new EmbedBuilder()
          .setColor(0xe67e22)
          .setTitle("⚙️ OTOMATİK SİSTEM BAKIM MODU")
          .setDescription(
            `⚠️ **Dikkat Yetkililer ve Kullanıcılar!**\n\n` +
            `Sistemde kritik bir çalışma zamanı hatası veya kararsızlık algılandığı için bot otomatik olarak **Bakım Modu**'na geçiş yapmıştır.\n\n` +
            `🛠️ *Geliştiriciler ve teknik ekip şu anda sistemi stabilize etmeye çalışmaktadır. Tüm komutlar ve fonksiyonlar geçici olarak askıya alınmıştır.*`
          )
          .setFooter({ text: "Eko Yıldız • Bakım Modu" })
          .setTimestamp();

        if (interaction.isRepliable()) {
          return interaction.reply({ embeds: [maintenanceEmbed], ephemeral: true }).catch(() => { });
        }
        return;
      }
    }

    try {
      // ── ATOMIC INTERACTION LOCK (DOUBLE-CLICK / RACE CONDITION PREVENTION) ──
      if (interaction.isButton() || interaction.isCommand()) {
        const LockManager = require("../services/security/LockManager");
        const actionKey = interaction.isButton() ? interaction.customId : interaction.commandName;
        const acquired = LockManager.acquireLock(interaction.user.id, actionKey);
        if (!acquired) {
          if (interaction.isRepliable()) {
            return interaction.reply({
              content: "⏳ **İşleminiz şu anda işleniyor.** Lütfen çift tıklamadan veya spam yapmadan tamamlanmasını bekleyin.",
              ephemeral: true
            }).catch(() => { });
          }
          return;
        }
      }

      // ── SYSTEM USAGE ANALYTICS METRIC TRACKING ──
      try {
        const { recordCommand, recordButtonClick, recordModalSubmit } = require("../services/usageTracker");
        if (interaction.isCommand()) {
          recordCommand(`/${interaction.commandName}`, interaction.user.id, interaction.guildId);
        } else if (interaction.isButton()) {
          recordButtonClick(interaction.customId, interaction.user.id, interaction.guildId);
        } else if (interaction.isModalSubmit()) {
          recordModalSubmit(interaction.customId, interaction.user.id, interaction.guildId);
        }
      } catch (_) { }

      // ── MODULAR BUTTON ROUTER (DDD ROUTING) ──
      if (interaction.isButton()) {
        const { routeButtonInteraction } = require("./buttons");
        const handledModular = await routeButtonInteraction(interaction);
        if (handledModular) return;
      }

      // ── Hata onay butonu (TAMAMDIR) ──────────────────────────────────────────
      if (interaction.isButton() && interaction.customId?.startsWith('error_ack_')) {
        await interaction.update({
          content: '✅ **Hata Okundu / İşaretlendi.**',
          embeds: [],
          components: []
        }).catch(() => { });
        return;
      }

      // ── Akıllı Komut Öneri Butonları (cmd_suggest_) ────────────────────────
      if (interaction.isButton() && interaction.customId?.startsWith('cmd_suggest_')) {
        const { createRoleBasedHelpPayload } = require('../services/helpService');
        const customId = interaction.customId;
        const parts = customId.split('_');
        const authorId = parts[3];

        if (authorId && authorId !== interaction.user.id) {
          return interaction.reply({ content: '❌ Bu butonları sadece komutu yazan kişi kullanabilir!', ephemeral: true });
        }

        if (customId.startsWith('cmd_suggest_all_')) {
          const payload = createRoleBasedHelpPayload(interaction.member, interaction.user);
          await interaction.update(payload).catch(() => {});
          return;
        } else if (customId.startsWith('cmd_suggest_run_')) {
          const cmdName = parts.slice(4).join('_') || parts[3];
          const { commands, afkData, levelData, dailyData, warnData, disabledCommands } = require('../ekoyildiz/commands');
          const targetCmd = commands.get(cmdName?.toLowerCase()) || (cmdName ? commands.get(cmdName.toLowerCase().replace(/[^a-z0-9]/g, '')) : null);

          if (targetCmd) {
            await interaction.deferUpdate().catch(() => {});
            try {
              const fakeMsg = {
                content: `e!${targetCmd.name}`,
                author: interaction.user,
                member: interaction.member,
                guild: interaction.guild,
                channel: interaction.channel,
                client: interaction.client,
                mentions: { users: new Map(), members: new Map() },
                reply: async (p) => {
                  if (interaction.channel) {
                    if (typeof p === 'string') return await interaction.channel.send({ content: p });
                    return await interaction.channel.send(p);
                  }
                }
              };
              const context = {
                client: interaction.client,
                commands,
                afkData,
                levelData,
                dailyData,
                warnData,
                disabledCommands
              };
              await targetCmd.execute(fakeMsg, [], context);
              await interaction.message.delete().catch(() => {});
            } catch (execErr) {
              console.error('[cmd_suggest_run Error]:', execErr);
            }
          } else {
            const payload = createRoleBasedHelpPayload(interaction.member, interaction.user);
            await interaction.update(payload).catch(() => {});
          }
          return;
        }
      }

      // ── Rol Tabanlı Komut Kategori Dropdown Menüsü ──────────────────────────
      if (interaction.isStringSelectMenu() && (interaction.customId?.startsWith('s_help_role_select_') || interaction.customId === 's_help_category_select')) {
        const { createRoleBasedHelpPayload } = require('../services/helpService');
        const selectedCat = interaction.values?.[0];
        const payload = createRoleBasedHelpPayload(interaction.member, interaction.user, selectedCat);
        await interaction.update(payload).catch(() => {});
        return;
      }

      // ── Verification Code Butonu ──────────────────────────────────────────
      if (interaction.isButton() && interaction.customId?.startsWith('verify_show_code_')) {
        const code = interaction.customId.split('_')[3];
        const { EmbedBuilder } = require("discord.js");
        const embed = new EmbedBuilder()
          .setTitle("📋 Doğrulama Kodunuz")
          .setDescription(`\`${code}\`\n\nBu kodu sitede giriş yaparken kullanabilirsiniz.`)
          .setColor(0x7c6af7);
        return interaction.reply({ embeds: [embed], ephemeral: true });
      }

      if (interaction.guild) {
        const { isGuildAuthorized } = require("../services/guildAuthService");
        const authorized = await isGuildAuthorized(interaction.guild);
        if (!authorized) {
          return interaction.reply({
            content: "❌ Merhaba, bu bot Eko Yıldız'a özeldir. Bu sebeple bu sunucuda herhangi bir komutumu veya sistemimi kullanamazsınız!",
            ephemeral: true
          }).catch(() => { });
        }
      }

      // ── Bot Doğrulama (PIN) Kontrolü ──
      const UserModel = require("../../models/User");
      let botUser = await UserModel.findOne({ discordId: interaction.user.id });

      // Sitede kodu onaylamış ama kaydına işlenmemiş kullanıcıyı burada doğrula.
      if ((!botUser || !botUser.botVerified) && interaction.isCommand()) {
        try {
          const VerificationCode = require("../../models/VerificationCode");
          if (await VerificationCode.hasVerified(interaction.user.id)) {
            if (!botUser) {
              botUser = await UserModel.create({ discordId: interaction.user.id, discordUsername: interaction.user.username, botVerified: true, botVerifiedAt: new Date() });
            } else {
              botUser.botVerified = true;
              if (!botUser.botVerifiedAt) botUser.botVerifiedAt = new Date();
              if (typeof botUser.save === "function") await botUser.save();
            }
            require("../../models/Store").saveStoreNow();
          }
        } catch (err) { console.warn("[bot-verify-gate]", err.message); }
      }

      const isDogrulaCmd = interaction.isCommand() && interaction.commandName === 'dogrula';

      // Doğrulama zorunluluğu kapalı: her güncelleme/yeniden başlatmadan sonra kullanıcıya tekrar
      // doğrulama sorulmasın. Gerekirse BOT_VERIFY_GATE=1 ortam değişkeniyle yeniden açılır.
      const verifyGateOn = process.env.BOT_VERIFY_GATE === '1';
      if (verifyGateOn && interaction.isCommand() && !isDogrulaCmd && (!botUser || !botUser.botVerified)) {
        if (interaction.isRepliable()) {
          const VerificationCode = require("../../models/VerificationCode");
          const { BASE_URL } = require("../../config");
          const { EmbedBuilder, ButtonBuilder, ButtonStyle, ActionRowBuilder } = require("discord.js");

          const code = VerificationCode.create(interaction.user.id);
          const verifyUrl = `${BASE_URL || 'https://eko.hs.vc'}/verify?code=${code}`;

          const verifyBtn = new ButtonBuilder()
            .setLabel("🔐 Doğrulamak İçin Tıkla")
            .setStyle(ButtonStyle.Link)
            .setURL(verifyUrl);

          const row = new ActionRowBuilder().addComponents(verifyBtn);

          const embed = new EmbedBuilder()
            .setTitle("🔐 Bot Doğrulaması Gerekli")
            .setDescription(
              `❌ **Doğrulama Gerekli!**\nBotu kullanabilmek için aşağıdaki linkten hesabını doğrulaman gerek.\n\n` +
              `**Doğrulama Kodu:** \`${code}\`\n\n` +
              `1️⃣ **"Doğrulamak İçin Tıkla"** butonuna tıklayarak hesabınızı bağlayın/doğrulayın.\n` +
              `2️⃣ Alternatif olarak yukarıdaki kodu kopyalayıp doğrulama sayfasında manuel olarak da girebilirsiniz.\n\n` +
              `_Bu kod 30 dakika boyunca geçerlidir._`
            )
            .setColor(0xe74c3c)
            .setFooter({ text: "Sentara Doğrulama Sistemi" })
            .setTimestamp();

          return interaction.reply({
            embeds: [embed],
            components: [row],
            ephemeral: true
          }).catch(() => { });
        }
        return;
      }

      // ── AI Sunucu Yönetim Butonları ──────────────────────────────────────────
      if (interaction.isButton() && (interaction.customId?.startsWith('ai_mgmt_approve_') || interaction.customId?.startsWith('ai_mgmt_reject_'))) {
        const { handleManagementButton } = require("../services/aiManagementService");
        await handleManagementButton(interaction);
        return;
      }

      // ── Anket Evet/Hayır butonu ───────────────────────────────────────────
      if (interaction.isButton() && (interaction.customId?.startsWith('survey_yes_') || interaction.customId?.startsWith('survey_no_'))) {
        await handleSurveyButton(interaction, client);
        return;
      }
      // ── Moderatör mülakat Evet/Hayır butonu ───────────────────────────────
      if (interaction.isButton() && (interaction.customId?.startsWith('mod_interview_yes_') || interaction.customId?.startsWith('mod_interview_no_'))) {
        await handleInterviewButton(interaction, client);
        return;
      }
      // ── Form Mülakatı butonları (fint_) ────────────────────────────────────
      if (interaction.isButton() && interaction.customId?.startsWith('fint_')) {
        const { handleFormInterviewButton } = require('../services/formInterviewService');
        const handled = await handleFormInterviewButton(interaction);
        if (handled) return;
      }
      // ── Koç butonları ────────────────────────────────────────────────────
      if (interaction.isButton() && interaction.customId?.startsWith('coach_')) {
        await handleCoachButton(interaction, client);
        return;
      }
      // ── DM Ticket Butonları (Tüm Mod, Hub ve Kullanıcı Eylemleri) ─────────
      if (interaction.isButton() && interaction.customId?.startsWith('dm_')) {
        const handled = await handleDMButton(interaction, client);
        if (handled) return;
      }
      // ── Ban onayla/reddet butonu ───────────────────────────────────────────
      if (interaction.isButton() && (interaction.customId?.startsWith('ban_approve_') || interaction.customId?.startsWith('ban_reject_'))) {
        await handleBanButton(interaction, client);
        return;
      }
      // ── Warn/Mute butonu ──────────────────────────────────────────────────
      if (interaction.isButton() && (interaction.customId?.startsWith('warn_approve_') || interaction.customId?.startsWith('warn_ban_') || interaction.customId?.startsWith('warn_reject_'))) {
        await handleWarnButton(interaction, client);
        return;
      }
      // ── Reklam link butonu ────────────────────────────────────────────────
      if (interaction.isButton() && interaction.customId?.startsWith('ad_link_')) {
        await handleAdLinkButton(interaction, client);
        return;
      }
      // ── Reklam link modal submit ──────────────────────────────────────────
      if (interaction.isModalSubmit() && interaction.customId?.startsWith('ad_link_modal_')) {
        await handleAdLinkModal(interaction, client);
        return;
      }
      // ── Discord Sunucu Abuse Butonları ──────────────────────────────────────
      if (interaction.isButton() && interaction.customId?.startsWith("disc_abuse_")) {
        await handleDiscordAbuseButton(interaction);
        return;
      }
      // ── Gece Otomatik Ban Geri Al Butonu ────────────────────────────────────
      if (interaction.isButton() && interaction.customId?.startsWith("night_unban_")) {
        await handleNightUnbanButton(interaction);
        return;
      }
      // ── Roblox Abuse Butonları ────────────────────────────────────────────
      if (interaction.isButton() && (interaction.customId?.startsWith("rbx_abuse_demote_") || interaction.customId?.startsWith("rbx_abuse_ignore_"))) {
        await handleAbuseButton(interaction);
        return;
      }
      // ── TMT sistemi: ban affı talepleri ve oyun yasağı onayları (tmtx_*) ──
      if ((interaction.isButton() || interaction.isModalSubmit()) && interaction.customId?.startsWith('tmtx_')) {
        await require("../services/tmtSystem").handleComponent(interaction);
        return;
      }
      // ── Ban İtiraz Butonu (DM'den tıklanan) ────────────────────────────────
      if (interaction.isButton() && interaction.customId?.startsWith('ban_appeal_')) {
        await handleAppealButton(interaction);
        return;
      }
      // ── Ban İtiraz Karar Butonları (Onayla/Reddet/Soru/Log/DM) ────────────
      if (interaction.isButton() && (
        interaction.customId?.startsWith('appeal_accept_') ||
        interaction.customId?.startsWith('appeal_reject_') ||
        interaction.customId?.startsWith('appeal_ask_') ||
        interaction.customId?.startsWith('appeal_logs_') ||
        interaction.customId?.startsWith('appeal_dm_')
      )) {
        await handleAppealDecisionButton(interaction, client);
        return;
      }
      // ── DM Ticket Modal Submit ─────────────────────────────────────────────
      if (interaction.isModalSubmit() && interaction.customId?.startsWith('dm_')) {
        const handled = await handleDMModal(interaction, client);
        if (handled) return;
      }
      // ── Ban İtiraz Modal Submit (form) ─────────────────────────────────────
      if (interaction.isModalSubmit() && interaction.customId?.startsWith('ban_appeal_modal_')) {
        await handleAppealModalSubmit(interaction, client);
        return;
      }
      // ── Ban İtiraz Modal Submit (red/soru) ─────────────────────────────────
      if (interaction.isModalSubmit() && (
        interaction.customId?.startsWith('appeal_reject_modal_') ||
        interaction.customId?.startsWith('appeal_ask_modal_')
      )) {
        await handleAppealModalExtras(interaction, client);
        return;
      }
      // ── Moderatör Okulu Panel Atma Modal Submit ────────────────────────────
      if (interaction.isModalSubmit() && interaction.customId === 'modschool_kick_modal') {
        const userId = interaction.fields.getTextInputValue('kick_user_id').trim();
        const { MOD_SCHOOL_GUILD_ID } = require('../../config');
        await interaction.deferReply({ ephemeral: true });

        try {
          // 1. Kick from Mod School Guild
          const schoolGuild = await client.guilds.fetch(MOD_SCHOOL_GUILD_ID || "1214979144807415848").catch(() => null);
          if (schoolGuild) {
            const member = await schoolGuild.members.fetch(userId).catch(() => null);
            if (member) {
              await member.kick('Yönetim Paneli: Moderatör Okulundan atıldı.').catch(() => { });
            }
          }

          // 2. Remove progress from DB
          const User = require('../../models/User');
          const dbUser = await User.findOne({ discordId: userId });
          if (dbUser && dbUser.moderatorSchool) {
            dbUser.moderatorSchool.status = 'none';
            dbUser.moderatorSchool.startedAt = null;
            dbUser.moderatorSchool.currentStage = 0;
            await dbUser.save();
          }

          await interaction.editReply({ content: `✅ **İşlem Başarılı!** <@${userId}> (\`${userId}\`) adlı kullanıcının okuldaki kaydı silindi ve eğitim sunucusundan uzaklaştırıldı.` });
        } catch (err) {
          console.error('[modSchoolKick] Error:', err.message);
          await interaction.editReply({ content: '❌ İşlem sırasında bir hata oluştu.' });
        }
        return;
      }
      // ── EkoYıldız Canlı Sohbet, Düello & Rezervasyon Butonları ─────────────
      if (interaction.customId && (
        interaction.customId.startsWith("accept_duel_") ||
        interaction.customId.startsWith("reject_duel_") ||
        interaction.customId.startsWith("duel_") ||
        interaction.customId.startsWith("queue_") ||
        interaction.customId.startsWith("chat_") ||
        interaction.customId.startsWith("res_") ||
        interaction.customId.startsWith("block_")
      )) {
        try {
          const chatService = require("../ekoyildiz/services/chatService");
          await chatService.handleInteraction(client, interaction);
          return;
        } catch (chatErr) {
          console.error('[EkoYildiz Chat Interaction Error]:', chatErr.message);
        }
      }

      // ── Mod İşlem Onay/Red Butonları ────────────────────────────────────────
      if (interaction.isButton() && (interaction.customId?.startsWith("modact_approve_") || interaction.customId?.startsWith("modact_reject_"))) {
        await handleModActionApproval(interaction);
        return;
      }
      // ── Hapis Olayı Müdahale Butonları ──────────────────────────────────────
      if (interaction.isButton() && interaction.customId?.startsWith("jail_act_")) {
        const { handleJailButtonInteraction } = require("../services/jailService");
        await handleJailButtonInteraction(interaction);
        return;
      }
      if (interaction.isButton() && interaction.customId?.startsWith("iskence_kapat_")) {
        const channelId = interaction.customId.replace("iskence_kapat_", "");
        if (interaction.channelId === channelId) {
          await interaction.reply({ content: "🔥 İşkence odası kapatılıyor..." });
          setTimeout(() => interaction.channel.delete().catch(() => { }), 3000);
        } else {
          await interaction.reply({ content: "Bu işlem sadece işkence odasında yapılabilir.", ephemeral: true });
        }
        return;
      }
      // ── Hapis Sorgu ve Avukat Sistemi ──────────────────────────────────────
      if (interaction.isButton() && (
        interaction.customId?.startsWith('jail_sorgula_') ||
        interaction.customId?.startsWith('avukat_accept_') ||
        interaction.customId?.startsWith('interrogation_convert_') ||
        interaction.customId?.startsWith('interrogation_close_')
      )) {
        const {
          handleSorgulaButton,
          handleLawyerAcceptButton,
          handleConvertInvestigationButton,
          handleCloseInterrogationButton
        } = require("../services/interrogationService");

        if (interaction.customId.startsWith('jail_sorgula_')) {
          await handleSorgulaButton(interaction);
        } else if (interaction.customId.startsWith('avukat_accept_')) {
          await handleLawyerAcceptButton(interaction);
        } else if (interaction.customId.startsWith('interrogation_convert_')) {
          await handleConvertInvestigationButton(interaction);
        } else if (interaction.customId.startsWith('interrogation_close_')) {
          await handleCloseInterrogationButton(interaction);
        }
        return;
      }
      // ── Yetkililik Sınavı Butonları ─────────────────────────────────────────
      if (interaction.isButton() && interaction.customId === 'exam_start_trigger') {
        await handleStartTrigger(interaction);
        return;
      }
      if (interaction.isButton() && interaction.customId === 'exam_delay_1h') {
        await handleDelayExam1h(interaction);
        return;
      }
      if (interaction.isButton() && interaction.customId?.startsWith('exam_ans_')) {
        await handleAnswerInteraction(interaction, client);
        return;
      }

      // ── EkoCoin Mağazası Satın Alma (Select Menu) ───────────────────────────
      if (interaction.isStringSelectMenu() && interaction.customId === 'ekocoin_satin_al') {
        const p = await StaffProgress.findOne({ userId: interaction.user.id });
        if (!p) {
          return interaction.reply({ content: '❌ Kayıt bulunamadı.', ephemeral: true });
        }
        const item = interaction.values[0];
        let price = 0;
        let roleName = '';
        let successMessage = '';

        if (item === 'color_green') { price = 500; roleName = '- YEŞİL ROL RENGİ -'; successMessage = '🎨 Yeşil Rol Rengi satın alındı!'; }
        else if (item === 'color_red') { price = 500; roleName = '- KIRMIZI ROL RENGİ -'; successMessage = '🎨 Kırmızı Rol Rengi satın alındı!'; }
        else if (item === 'color_blue') { price = 500; roleName = '- MAVİ ROL RENGİ -'; successMessage = '🎨 Mavi Rol Rengi satın alındı!'; }
        else if (item === 'color_yellow') { price = 500; roleName = '- SARI ROL RENGİ -'; successMessage = '🎨 Sarı Rol Rengi satın alındı!'; }
        else if (item === 'color_purple') { price = 500; roleName = '- MOR ROL RENGİ -'; successMessage = '🎨 Mor Rol Rengi satın alındı!'; }
        else if (item === 'color_pink') { price = 500; roleName = '- PEMBE ROL RENGİ -'; successMessage = '🎨 Pembe Rol Rengi satın alındı!'; }
        else if (item === 'color_orange') { price = 500; roleName = '- TURUNCU ROL RENGİ -'; successMessage = '🎨 Turuncu Rol Rengi satın alındı!'; }
        else if (item === 'item_leave_1day' || item === 'ekstra_izin') { price = 2000; successMessage = '🏖️ +1 Gün İzin Hakkı satın alındı!'; }

        if ((p.gamification?.ecoCoins || 0) < price) {
          return interaction.reply({ content: `❌ Yetersiz E.C.! (Gereken: ${price} E.C. - Sizin: ${p.gamification?.ecoCoins || 0} E.C.)`, ephemeral: true });
        }

        // Fiyatı Düş
        p.gamification.ecoCoins -= price;

        // Ödülü Ver
        if (item.startsWith('color_')) {
          const guild = interaction.client.guilds.cache.get(require('../../config').GUILD_ID);
          if (guild) {
            let colorRole = guild.roles.cache.find(r => r.name === roleName);
            if (!colorRole) {
              let roleColor = '#000000';
              if (item === 'color_green') roleColor = '#2ecc71';
              else if (item === 'color_red') roleColor = '#e74c3c';
              else if (item === 'color_blue') roleColor = '#3498db';
              else if (item === 'color_yellow') roleColor = '#f1c40f';
              else if (item === 'color_purple') roleColor = '#9b59b6';
              else if (item === 'color_pink') roleColor = '#ff9ff3';
              else if (item === 'color_orange') roleColor = '#e67e22';

              colorRole = await guild.roles.create({
                name: roleName,
                color: roleColor,
                reason: 'EkoCoin Mağazası - Renk Rolü Satın Alma'
              });
            }
            const member = await guild.members.fetch(interaction.user.id).catch(() => null);
            if (member && colorRole) {
              const existingColorRoles = member.roles.cache.filter(r => r.name.startsWith('- ') && r.name.endsWith(' RENGİ -'));
              for (const r of existingColorRoles.values()) {
                await member.roles.remove(r.id).catch(() => { });
              }
              await member.roles.add(colorRole.id).catch(() => { });
            }
          }
        } else if (item === 'item_leave_1day' || item === 'ekstra_izin') {
          p.stats.breakCredits = (p.stats.breakCredits || 0) + 1;
        }

        await p.save();

        let extraMsg = '';
        if (interaction.guild && interaction.guild.id === '1367646464804655104') {
          const uId = interaction.user.id;
          try {
            const mainGuild = await interaction.client.guilds.fetch('1367646464804655104').catch(() => null);
            if (mainGuild) {
              const memberToReward = await mainGuild.members.fetch(uId).catch(() => null);
              if (memberToReward) {
                let shopRole = mainGuild.roles.cache.find(r => r.name === '🛒 Mağaza Müdavimi');
                if (!shopRole) {
                  shopRole = await mainGuild.roles.create({
                    name: '🛒 Mağaza Müdavimi',
                    color: '#1abc9c',
                    hoist: false,
                    position: 1,
                    reason: 'Gizli Başarım Sistemi'
                  });
                }
                if (shopRole && !memberToReward.roles.cache.has(shopRole.id)) {
                  await memberToReward.roles.add(shopRole.id).catch(() => { });
                  memberToReward.send('🎉 **Gizli Başarım Kazanıldı: Mağaza Müdavimi!**\nEkoCoin mağazasından ilk alışverişinizi başarıyla yaptınız ve `🛒 Mağaza Müdavimi` rolünü kazandınız!').catch(() => { });
                  extraMsg = '\n\n🛒 **Alışverişin ödüllendirildi! Mağaza Müdavimi gizli başarımını açtın, DM kutuna bak!**';
                }
              }
            }
          } catch (_) { }
        }

        return interaction.reply({ content: `✅ ${successMessage}${extraMsg}\n💰 Kalan Bakiye: ${p.gamification.ecoCoins} E.C.`, ephemeral: true });
      }
      if (interaction.isModalSubmit() && interaction.customId === "modal_staff_leave_request") {
        const StaffLeaveService = require("../services/staffLeaveService");
        await StaffLeaveService.submitLeaveRequest(interaction);
        return;
      }
      // ── Roblox Etkileşimleri ──────────────────────────────────────────────
      if (
        (interaction.isStringSelectMenu() && (interaction.customId === "roblox_group_select" || interaction.customId === "rbx_sel_verify_method" || interaction.customId.startsWith("roblox_rank_select"))) ||
        (interaction.isButton() && interaction.customId?.startsWith("rbx_btn_")) ||
        (interaction.isModalSubmit() && interaction.customId?.startsWith("rbx_mod_"))
      ) {
        await handleRobloxInteractions(interaction);
        return;
      }
      // ── RobloxDevs & Robloxland Etkileşimleri (Yetkili Alım, Destek, Satış, Dolandırıcı Bildir, Reklam) ──
      try {
        const { handleRobloxDevsInteraction } = require("../services/robloxDevsSetupService");
        const handled = await handleRobloxDevsInteraction(interaction);
        if (handled) return;
      } catch (rdIntErr) {
        console.error("[RobloxDevs Interaction Error]:", rdIntErr.message);
      }

      // ── RobloxLand İstek & Öneri Yanıt ve Anonim DM Köprüsü ────────────────
      try {
        const { handleSuggestionInteraction } = require("../services/robloxLandSuggestionService");
        const handledSug = await handleSuggestionInteraction(interaction, client);
        if (handledSug) return;
      } catch (sugIntErr) {
        console.error("[SuggestionInteraction Error]:", sugIntErr.message);
      }

      // ── RobloxLand AutoMod Küfür & Ceza Etkileşimleri ───────────────────────
      try {
        const { handleAutoModInteraction } = require("../services/robloxLandAutoModService");
        const handledAutoMod = await handleAutoModInteraction(interaction, client);
        if (handledAutoMod) return;
      } catch (autoModIntErr) {
        console.error("[RobloxLandAutoMod Interaction Error]:", autoModIntErr.message);
      }

      // ── RobloxLand 15 Bölümlük SSS Etkileşimleri (Bölüm Seç, Önceki, Sonraki) ──
      try {
        const { handleFaqInteraction } = require("../services/robloxLandFaqService");
        const handledFaq = await handleFaqInteraction(interaction);
        if (handledFaq) return;
      } catch (faqIntErr) {
        console.error("[RobloxLandFAQ Interaction Error]:", faqIntErr.message);
      }

      await handleInteraction(interaction);
    } catch (err) {
      console.error("[interactionCreate]", err);
      try {
        const { sendErrorReplyWithButton } = require("../services/errorReporter");
        if (interaction.isRepliable()) {
          await sendErrorReplyWithButton(interaction, err, interaction);
        }
      } catch (reporterErr) {
        console.error("[interactionCreate] Reporter error:", reporterErr.message);
        const { Ephemeral } = require("../utils/interaction");
        if (interaction.isRepliable()) {
          const errorContent = `❌ Bir hata oluştu: ${err.message}`;
          if (interaction.deferred || interaction.replied) {
            await interaction.editReply({ content: errorContent }).catch(() => null);
          } else {
            await interaction
              .reply({ content: errorContent, flags: Ephemeral })
          }
        }
      }
    } finally {
      if (deferTimer) clearTimeout(deferTimer);
      if (modalDeferTimer) clearTimeout(modalDeferTimer);
    }
  });
}

async function handleInteraction(interaction) {
  if (interaction.isButton()) {
    if (interaction.customId?.startsWith('elcisi_')) {
      const {
        handleAmbassadorAuditButton,
        handleAmbassadorRequestButton,
        handleAmbassadorCourtButton,
        handleAmbassadorAdvancedButton
      } = require("../services/toplulukElcisiService");
      if (interaction.customId.startsWith('elcisi_audit_')) return handleAmbassadorAuditButton(interaction, interaction.client);
      if (interaction.customId.startsWith('elcisi_req_')) return handleAmbassadorRequestButton(interaction, interaction.client);
      if (interaction.customId.startsWith('elcisi_court_')) return handleAmbassadorCourtButton(interaction, interaction.client);
      if (interaction.customId.startsWith('elcisi_protocol0_') || interaction.customId.startsWith('elcisi_senate_') || interaction.customId.startsWith('elcisi_ghost_')) {
        return handleAmbassadorAdvancedButton(interaction, interaction.client);
      }
    }
    if (interaction.customId?.startsWith('mod_interview_comment_')) {
      const { handleInterviewCommentButton } = require("../services/modInterview");
      return handleInterviewCommentButton(interaction);
    }
    const voiceResult = await handleVoiceButton(interaction);
    if (voiceResult !== null) return voiceResult;
    if (interaction.customId?.startsWith('ekoai_')) {
      return require("../services/ekoAITicketService").handleButtonInteraction(interaction);
    }
    return handleButtonInteraction(interaction);
  }

  if (interaction.isStringSelectMenu() || interaction.isUserSelectMenu() || interaction.isRoleSelectMenu() || interaction.isChannelSelectMenu()) {
    if (interaction.customId?.startsWith('elcisi_fix_penalty_')) {
      const { handleAmbassadorFixSelect } = require("../services/toplulukElcisiService");
      return handleAmbassadorFixSelect(interaction, interaction.client);
    }
    const voiceSel = await handleVoiceSelect(interaction);
    if (voiceSel !== null) return voiceSel;
    return handleSelectInteraction(interaction);
  }

  if (interaction.isModalSubmit()) {
    if (interaction.customId?.startsWith('modal_mod_interview_comment_')) {
      const { handleInterviewCommentModal } = require("../services/modInterview");
      return handleInterviewCommentModal(interaction, interaction.client);
    }
    const voiceModal = await handleVoiceModal(interaction);
    if (voiceModal !== null) return voiceModal;
    return handleModalSubmit(interaction);
  }

  if (interaction.isChatInputCommand()) {
    if (interaction.commandName === "tmt") {
      return require("../services/tmtSystem").handleSlash(interaction);
    }
    if (interaction.commandName === "panel") {
      const { handlePanelSlashCommand } = require("./panelCommandHandler");
      return handlePanelSlashCommand(interaction);
    }

    // ── Gizli Başarım: Botun Kankası ──
    if (interaction.guild && interaction.guild.id === '1367646464804655104') {
      const uId = interaction.user.id;
      let cmds = botFriendTracker.get(uId) || 0;
      cmds++;
      botFriendTracker.set(uId, cmds);

      if (cmds === 100) {
        try {
          const mainGuild = await interaction.client.guilds.fetch('1367646464804655104').catch(() => null);
          if (mainGuild) {
            const memberToReward = await mainGuild.members.fetch(uId).catch(() => null);
            if (memberToReward) {
              let botFriendRole = mainGuild.roles.cache.find(r => r.name === '🤖 Botun Kankası');
              if (!botFriendRole) {
                botFriendRole = await mainGuild.roles.create({
                  name: '🤖 Botun Kankası',
                  color: '#1abc9c', // Turkuaz
                  hoist: false,
                  position: 1,
                  reason: 'Gizli Başarım Sistemi'
                });
              }
              if (botFriendRole && !memberToReward.roles.cache.has(botFriendRole.id)) {
                await memberToReward.roles.add(botFriendRole.id).catch(() => { });
                memberToReward.send('🎉 **Gizli Başarım Kazanıldı: Botun Kankası!**\nBotun komutlarını tam 100 kez kullanarak botla en çok ilgilenenlerden biri oldun ve `🤖 Botun Kankası` rolünü kazandın!').catch(() => { });
              }
            }
          }
        } catch (_) { }
      }
    }

    let cmdInteraction = interaction;
    if (["fire", "promote", "demote", "staff-setstats"].includes(interaction.commandName)) {
      const mappedName = {
        "fire": "personelkov",
        "promote": "promote",
        "demote": "tenzilat",
        "staff-setstats": "personelayarla"
      }[interaction.commandName];

      cmdInteraction = new Proxy(interaction, {
        get(target, prop) {
          if (prop === "commandName") return mappedName;
          const val = target[prop];
          return typeof val === 'function' ? val.bind(target) : val;
        }
      });
    }

    let result = await handleGeneralCommand(cmdInteraction);
    if (result !== null) return result;

    result = await handleEconomyCommand(interaction);
    if (result !== null) return result;

    result = await handleFunCommand(interaction);
    if (result !== null) return result;

    result = await handleModerationCommand(interaction);
    if (result !== null) return result;

    // Fallback to legacy slashHandler for left-behind commands (e.g. grupcekeko, grupcekekogerial)
    const { handleSlashCommand } = require("./slashHandler");
    result = await handleSlashCommand(interaction);
    if (result !== null) return result;

    return null;
  }

  return null;
}

module.exports = { initializeDiscordHandlers };

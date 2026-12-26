--[[
	TMTAnalyticsAndExperiments (ServerScriptService.TMTAnalyticsAndExperiments)
	create.roblox.com Analytics & Experiments tam entegrasyonu (mevcut scriptlere dokunmaz).

	Otomatik olarak create.roblox.com panelinde şu grafikleri doldurur:
	1) Onboarding Funnel (Analytics -> Funnels -> Onboarding):
	   1: Oyuna Girdi -> 2: Karakter Yuklendi -> 3: Takim/Brans Secildi ->
	   4: Ilk XP Kazanildi -> 5: Ilk TL Kazanildi -> 6: 5 Dk Aktif -> 7: 15 Dk Aktif
	2) Economy Analytics (Analytics -> Economy):
	   Elmas (₺) kazanma (Source) ve harcama (Sink) akışları + bakiye takibi
	3) Custom Events (Analytics -> Custom Events):
	   XP_Kazanildi, Takim_Degisimi, Oturum_Suresi_Dakika, Experiment_Exposure
	4) A/B Deneyi (Experiments):
	   Oyuncuları deterministik olarak Control / VariantA gruplarına ayırır ve
	   create.roblox.com'da karşılaştırılabilir şekilde Custom Event olarak kaydeder.
]]

local Players = game:GetService("Players")
local AnalyticsService = game:GetService("AnalyticsService")

local CURRENCY_NAME = "TL"

local function rankTier(player: Player): string
	local r = tonumber(player:GetAttribute("TMTRank")) or 0
	if r >= 29 then
		return "YK_Ustu"
	elseif r >= 22 then
		return "General"
	elseif r >= 14 then
		return "Subay"
	elseif r >= 2 then
		return "Astsubay_Erbas"
	elseif r >= 1 then
		return "Er"
	end
	return "Misafir"
end

local function safeOnboarding(player: Player, step: number, name: string)
	pcall(function()
		AnalyticsService:LogOnboardingFunnelStepEvent(player, step, name)
	end)
end

local function safeCustom(player: Player, eventName: string, value: number, fields: { [string]: string }?)
	pcall(function()
		if fields then
			local mapped = {}
			local idx = 1
			for k, v in pairs(fields) do
				if idx == 1 then
					mapped[Enum.AnalyticsCustomFieldKeys.CustomField01.Name] = k .. ":" .. tostring(v)
				elseif idx == 2 then
					mapped[Enum.AnalyticsCustomFieldKeys.CustomField02.Name] = k .. ":" .. tostring(v)
				elseif idx == 3 then
					mapped[Enum.AnalyticsCustomFieldKeys.CustomField03.Name] = k .. ":" .. tostring(v)
				end
				idx += 1
			end
			AnalyticsService:LogCustomEvent(player, eventName, value, mapped)
		else
			AnalyticsService:LogCustomEvent(player, eventName, value)
		end
	end)
end

local function safeEconomy(player: Player, isSource: boolean, amount: number, endingBalance: number)
	if amount <= 0 then
		return
	end
	pcall(function()
		AnalyticsService:LogEconomyEvent(
			player,
			isSource and Enum.AnalyticsEconomyFlowType.Source or Enum.AnalyticsEconomyFlowType.Sink,
			CURRENCY_NAME,
			amount,
			math.max(0, endingBalance),
			isSource and Enum.AnalyticsEconomyTransactionType.Gameplay.Name or Enum.AnalyticsEconomyTransactionType.Shop.Name,
			isSource and "OyunIciKazanc" or "OyunIciHarcama"
		)
	end)
end

local sessionStart = {} -- [player] = os.clock()

local function onPlayerAdded(player: Player)
	sessionStart[player] = os.clock()

	-- A/B Experiment bucket (deterministik 50/50: Control vs BoostedOnboarding)
	local variant = (player.UserId % 2 == 0) and "VariantA" or "Control"
	player:SetAttribute("TMT_Exp_Onboarding", variant)

	-- Funnel Step 1: Oyuna Girdi
	safeOnboarding(player, 1, "Oyuna_Girdi")
	safeCustom(player, "Experiment_Exposure", 1, {
		Exp = "Onboarding_v1",
		Var = variant,
		Tier = rankTier(player),
	})

	local doneStep = { [1] = true }
	local function markStep(step: number, label: string)
		if doneStep[step] then
			return
		end
		doneStep[step] = true
		safeOnboarding(player, step, label)
	end

	-- Funnel Step 2: Karakter Yuklendi
	local function onChar()
		markStep(2, "Karakter_Yuklendi")
	end
	player.CharacterAdded:Connect(onChar)
	if player.Character then
		onChar()
	end

	-- Funnel Step 3 + Custom Event: Takim / Brans Secildi
	player:GetPropertyChangedSignal("Team"):Connect(function()
		local teamName = player.Team and player.Team.Name or "Yok"
		if teamName ~= "Sivil" and teamName ~= "Yok" then
			markStep(3, "Takim_Brans_Secildi")
		end
		safeCustom(player, "Takim_Degisimi", 1, {
			Team = teamName,
			Tier = rankTier(player),
		})
	end)

	-- XP ve Para (Elmas/TL) değişimlerini dinle (ilk DataStore yüklemesi için 4 sn bekle)
	task.spawn(function()
		task.wait(4)
		if not player.Parent then
			return
		end

		local lastXp = math.floor(tonumber(player:GetAttribute("XP")) or 0)
		local lastElmas = math.floor(tonumber(player:GetAttribute("Elmas")) or 0)

		player:GetAttributeChangedSignal("XP"):Connect(function()
			local cur = math.floor(tonumber(player:GetAttribute("XP")) or 0)
			local delta = cur - lastXp
			lastXp = cur
			if delta > 0 then
				markStep(4, "Ilk_XP_Kazanildi")
				safeCustom(player, "XP_Kazanildi", delta, {
					Team = player.Team and player.Team.Name or "Sivil",
					Tier = rankTier(player),
				})
			end
		end)

		player:GetAttributeChangedSignal("Elmas"):Connect(function()
			local cur = math.floor(tonumber(player:GetAttribute("Elmas")) or 0)
			local delta = cur - lastElmas
			lastElmas = cur
			if delta > 0 then
				markStep(5, "Ilk_TL_Kazanildi")
				safeEconomy(player, true, delta, cur)
			elseif delta < 0 then
				safeEconomy(player, false, math.abs(delta), cur)
			end
		end)

		-- Funnel Step 6 (5 dk aktif) ve Step 7 (15 dk aktif)
		task.delay(300, function()
			if player.Parent then
				markStep(6, "Aktif_5_Dakika")
			end
		end)
		task.delay(900, function()
			if player.Parent then
				markStep(7, "Aktif_15_Dakika")
			end
		end)
	end)
end

Players.PlayerAdded:Connect(onPlayerAdded)
for _, p in Players:GetPlayers() do
	onPlayerAdded(p)
end

Players.PlayerRemoving:Connect(function(player)
	local startT = sessionStart[player]
	sessionStart[player] = nil
	if startT then
		local mins = math.max(1, math.floor((os.clock() - startT) / 60))
		safeCustom(player, "Oturum_Suresi_Dakika", mins, {
			Team = player.Team and player.Team.Name or "Sivil",
			Tier = rankTier(player),
			Var = tostring(player:GetAttribute("TMT_Exp_Onboarding") or "Control"),
		})
	end
end)

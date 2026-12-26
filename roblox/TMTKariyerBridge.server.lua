--[[
	TMTKariyerBridge (ServerScriptService.TMTKariyerBridge)
	Mevcut bemsentara ↔ Roblox köprüsünü (ServerStorage.TMTBotAyar@BotURL + Secret "TMT_BOT_KEY")
	kullanarak oyunun GERÇEK XP (GorevSistemi / TMTGorev_v1), Para (Ekonomi.GorevElmasSistemi /
	TMTElmas_v1) ve Kariyer sistemini İdari Kurul Discord düzenini HİÇ BOZMADAN çift yönlü entegre eder.

	- Oyun → Bot: Oyuncunun "XP" ve "Elmas" (₺) attribute değişimlerini dinler, 15 sn debounce ile
	  POST <BotURL>/api/tmt/kariyer/sync uç noktasına güvenli senkronlar (mevcut scriptlere dokunmaz).
	- Discord / İdari Kurul → Oyun: DataStore "TMTKariyerBekleyen" (u_<UserId>) + MessagingService
	  "TMTKariyer" üzerinden gelen XP ve Para (₺) ödüllerini doğrudan GorevAPI("xp") ve
	  GorevElmasSistemi.ElmasVer / ElmasHarca ile oyuncunun gerçek bakiyesine işler ve bildirim gösterir.
	- İdari Kurul Bilgisi: GET <BotURL>/api/tmt/kariyer/<UserId> üzerinden oyuncuya
	  TMT_KariyerPuani, TMT_KariyerUnvan, TMT_KariyerSeviye, TMT_IdariUye, TMT_IdariRol, TMT_IdariTabur
	  attribute'larını yazar.
]]

local Players = game:GetService("Players")
local HttpService = game:GetService("HttpService")
local DataStoreService = game:GetService("DataStoreService")
local MessagingService = game:GetService("MessagingService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerStorage = game:GetService("ServerStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local PENDING_STORE
pcall(function()
	PENDING_STORE = DataStoreService:GetDataStore("TMTKariyerBekleyen")
end)
local TOPIC_NAME = "TMTKariyer"
local SYNC_DEBOUNCE = 15

local function getBotUrl(): string
	local ayar = ServerStorage:FindFirstChild("TMTBotAyar")
	local u = ayar and ayar:GetAttribute("BotURL")
	if type(u) == "string" and u ~= "" then
		return (u:gsub("/+$", ""))
	end
	return "https://eko.hs.vc"
end

local function getBotKey()
	local ok, key = pcall(HttpService.GetSecret, HttpService, "TMT_BOT_KEY")
	if ok and key then
		return key
	end
	return nil
end

local function apiRequest(method: string, path: string, bodyTable: { [string]: any }?)
	local key = getBotKey()
	if not key then
		return false, "TMT_BOT_KEY yok"
	end
	local ok, res = pcall(HttpService.RequestAsync, HttpService, {
		Url = getBotUrl() .. path,
		Method = method,
		Headers = {
			["Content-Type"] = "application/json",
			["x-api-key"] = key,
		},
		Body = bodyTable and HttpService:JSONEncode(bodyTable) or nil,
	})
	if not ok then
		return false, tostring(res)
	end
	if not res.Success then
		return false, ("HTTP %d"):format(res.StatusCode)
	end
	local decOk, decoded = pcall(HttpService.JSONDecode, HttpService, res.Body)
	if not decOk then
		return false, "JSON hatasi"
	end
	return true, decoded
end

local function elmasFn(ad: string)
	local ge = ServerScriptService:FindFirstChild("GorevElmasSistemi", true)
	return ge and ge:FindFirstChild(ad)
end

local function applyAttributes(player: Player, data: { [string]: any })
	if not player or not player.Parent or type(data) ~= "table" then
		return
	end
	player:SetAttribute("TMT_KariyerSeviye", tonumber(data.seviye) or 1)
	player:SetAttribute("TMT_KariyerPuani", tonumber(data.kariyerPuani) or 0)
	player:SetAttribute("TMT_KariyerUnvan", tostring(data.unvan or "Yeni Personel"))
	local idari = data.idariKurul
	if type(idari) == "table" then
		player:SetAttribute("TMT_IdariUye", idari.uye == true)
		player:SetAttribute("TMT_IdariRol", tostring(idari.rol or ""))
		player:SetAttribute("TMT_IdariTabur", tostring(idari.tabur or ""))
	end
end

-- Oyuncu bazlı senkron durumu (sonsuz döngü önlemek için internalGrant flag'i)
local state = {} -- [player] = { lastXp, lastElmas, dirty, timerRunning, internalGrant }

local function syncToBot(player: Player, reason: string?)
	local st = state[player]
	if not st then
		return
	end
	local curXp = math.floor(tonumber(player:GetAttribute("XP")) or 0)
	local curElmas = math.floor(tonumber(player:GetAttribute("Elmas")) or 0)
	local dXp = curXp - (st.lastXp or curXp)
	local dElmas = curElmas - (st.lastElmas or curElmas)
	st.lastXp = curXp
	st.lastElmas = curElmas
	st.dirty = false

	local ok, res = apiRequest("POST", "/api/tmt/kariyer/sync", {
		robloxId = tostring(player.UserId),
		xpDelta = dXp,
		paraDelta = dElmas,
		xpSnapshot = curXp,
		paraSnapshot = curElmas,
		tip = "oyun",
		kaynak = "oyun",
		sebep = reason or "Oyun ici senkron",
		nonce = HttpService:GenerateGUID(false),
	})
	if ok and type(res) == "table" and type(res.kariyer) == "table" then
		applyAttributes(player, res.kariyer)
	end
end

local function scheduleSync(player: Player)
	local st = state[player]
	if not st or st.internalGrant then
		return
	end
	st.dirty = true
	if st.timerRunning then
		return
	end
	st.timerRunning = true
	task.delay(SYNC_DEBOUNCE, function()
		if not state[player] then
			return
		end
		state[player].timerRunning = false
		if state[player].dirty and player.Parent then
			syncToBot(player, "Oyun ici XP/TL degisimi")
		end
	end)
end

-- Discord / İdari Kurul'dan gelen bekleyen XP/Para ödüllerini gerçek oyun ekonomisine işle
local function drainPendingRewards(player: Player)
	if not PENDING_STORE or not player or not player.Parent then
		return
	end
	local key = "u_" .. tostring(player.UserId)
	local items = nil
	local ok = pcall(function()
		PENDING_STORE:UpdateAsync(key, function(old)
			if type(old) == "table" and #old > 0 then
				items = old
				return {}
			end
			return nil
		end)
	end)
	if not ok or type(items) ~= "table" or #items == 0 then
		return
	end

	local st = state[player]
	if st then
		st.internalGrant = true
	end

	local totalXp, totalPara = 0, 0
	local lastReason = "İdari Kurul / Discord Ödülü"
	local gorevApi = ServerScriptService:FindFirstChild("GorevAPI")
	local elmasVer = elmasFn("ElmasVer")
	local elmasHarca = elmasFn("ElmasHarca")

	for _, item in ipairs(items) do
		if type(item) == "table" then
			local xp = math.floor(tonumber(item.xp) or 0)
			local para = math.floor(tonumber(item.para) or 0)
			if type(item.sebep) == "string" and item.sebep ~= "" then
				lastReason = item.sebep
			end
			if xp > 0 and gorevApi and gorevApi:IsA("BindableFunction") then
				pcall(gorevApi.Invoke, gorevApi, "xp", player, xp, lastReason)
				totalXp += xp
			end
			if para > 0 and elmasVer and elmasVer:IsA("BindableFunction") then
				pcall(elmasVer.Invoke, elmasVer, player, para)
				totalPara += para
			elseif para < 0 and elmasHarca and elmasHarca:IsA("BindableFunction") then
				pcall(elmasHarca.Invoke, elmasHarca, player, math.abs(para))
				totalPara += para
			end
		end
	end

	if st then
		st.lastXp = math.floor(tonumber(player:GetAttribute("XP")) or 0)
		st.lastElmas = math.floor(tonumber(player:GetAttribute("Elmas")) or 0)
		st.internalGrant = false
	end

	-- Mevcut oyun bildirim kanalından oyuncuya göster
	if totalXp ~= 0 or totalPara ~= 0 then
		local gorevRem = ReplicatedStorage:FindFirstChild("GorevRemote")
		if gorevRem and gorevRem:IsA("RemoteEvent") then
			local parcalar = {}
			if totalXp ~= 0 then
				table.insert(parcalar, (totalXp > 0 and "+" or "") .. tostring(totalXp) .. " XP")
			end
			if totalPara ~= 0 then
				table.insert(parcalar, (totalPara > 0 and "+₺" or "-₺") .. tostring(math.abs(totalPara)))
			end
			gorevRem:FireClient(player, "Bildirim", lastReason .. ": " .. table.concat(parcalar, " • "))
		end
	end

	-- İdari Kurul + Kariyer attribute'larını tazele
	local fOk, career = apiRequest("GET", "/api/tmt/kariyer/" .. tostring(player.UserId), nil)
	if fOk and type(career) == "table" then
		applyAttributes(player, career)
	end
end

-- Client HUD için salt-okunur RemoteFunction
local clientApi = ReplicatedStorage:FindFirstChild("TMTKariyerAPI")
if not clientApi then
	clientApi = Instance.new("RemoteFunction")
	clientApi.Name = "TMTKariyerAPI"
	clientApi.Parent = ReplicatedStorage
end

(clientApi :: RemoteFunction).OnServerInvoke = function(player: Player, action: string?, extra: any?)
	if action == "liderlik" then
		local tip = (extra == "xp" or extra == "para" or extra == "kariyer") and extra or "kariyer"
		local ok, data = apiRequest("GET", "/api/tmt/kariyer/liderlik?tip=" .. tip .. "&limit=15", nil)
		return ok and data or { tip = tip, liste = {} }
	end
	local ok, data = apiRequest("GET", "/api/tmt/kariyer/" .. tostring(player.UserId), nil)
	if ok and type(data) == "table" then
		applyAttributes(player, data)
		return data
	end
	return {
		xp = tonumber(player:GetAttribute("XP")) or 0,
		para = tonumber(player:GetAttribute("Elmas")) or 0,
		seviye = tonumber(player:GetAttribute("TMT_KariyerSeviye")) or 1,
		kariyerPuani = tonumber(player:GetAttribute("TMT_KariyerPuani")) or 0,
		unvan = tostring(player:GetAttribute("TMT_KariyerUnvan") or "Yeni Personel"),
	}
end

-- MessagingService: Discord / İdari Kurul ödülü gelince canlı işle
pcall(function()
	MessagingService:SubscribeAsync(TOPIC_NAME, function(msg)
		local ok, decoded = pcall(HttpService.JSONDecode, HttpService, msg.Data)
		if not ok or type(decoded) ~= "table" then
			return
		end
		local uid = tonumber(decoded.userId)
		if not uid then
			return
		end
		local p = Players:GetPlayerByUserId(uid)
		if p then
			task.spawn(drainPendingRewards, p)
		end
	end)
end)

local function onPlayerAdded(player: Player)
	task.spawn(function()
		-- GorevSistemi ve GorevElmasSistemi'nin DataStore'dan yüklemesi için kısa bekleme
		task.wait(3)
		if not player.Parent then
			return
		end

		state[player] = {
			lastXp = math.floor(tonumber(player:GetAttribute("XP")) or 0),
			lastElmas = math.floor(tonumber(player:GetAttribute("Elmas")) or 0),
			dirty = false,
			timerRunning = false,
			internalGrant = false,
		}

		player:GetAttributeChangedSignal("XP"):Connect(function()
			scheduleSync(player)
		end)
		player:GetAttributeChangedSignal("Elmas"):Connect(function()
			scheduleSync(player)
		end)

		-- 1) Bekleyen İdari Kurul / Discord ödüllerini uygula
		drainPendingRewards(player)
		-- 2) Başlangıç snapshot'ını senkronla + İdari Kurul attribute'larını al
		syncToBot(player, "Oyuna giris senkronu")
	end)
end

Players.PlayerAdded:Connect(onPlayerAdded)
for _, p in Players:GetPlayers() do
	onPlayerAdded(p)
end

Players.PlayerRemoving:Connect(function(player)
	if state[player] and state[player].dirty then
		syncToBot(player, "Oyundan cikis senkronu")
	end
	state[player] = nil
end)

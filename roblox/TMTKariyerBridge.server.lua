--[[
	TMTKariyerBridge.server.lua
	Yerleşim: ServerScriptService.TMTKariyerBridge

	Mevcut bemsentara ↔ Roblox köprüsünü (TMT_BOT_KEY + https://tmt.my.to) kullanarak
	oyun içi XP, Para (₺) ve Kariyer sistemini İdari Kurul Discord düzeniyle
	çift yönlü ve mevcut scriptleri HİÇ BOZMADAN entegre eder.

	Özellikler:
	- Mevcut leaderstats'ta Para/TL/Cash/XP/Seviye varsa üstüne yazar/senkronlar,
	  yoksa Player Attribute'ları (TMT_XP, TMT_Seviye, TMT_Para, TMT_KariyerPuani,
	  TMT_KariyerUnvan, TMT_IdariUye, TMT_IdariRol, TMT_IdariTabur) olarak yayınlar.
	- Oyuncu her 5 dakika aktif kaldığında otomatik +15 XP ve +₺50 kazanır.
	- Discord'dan (/tmt kariyer ekle) veya İdari Kurul raporlarından kazanılan
	  XP/Para ödüllerini TMTKariyerBekleyen DataStore + TMTKariyer MessagingService
	  üzerinden anında oyuncuya aktarır.
	- ReplicatedStorage.TMTKariyerAPI (RemoteFunction) + ServerStorage.TMTKariyerOdulVer
	  (BindableFunction) ile mevcut eğitim, patrol, denetim veya mağaza scriptleri
	  tek satırda XP/Para ekleyebilir.
]]

local Players = game:GetService("Players")
local HttpService = game:GetService("HttpService")
local DataStoreService = game:GetService("DataStoreService")
local MessagingService = game:GetService("MessagingService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerStorage = game:GetService("ServerStorage")
local RunService = game:GetService("RunService")

-- Mevcut bemsentara köprü ayarları (TMTMadalya ile aynı secret)
local BASE_URL = "https://tmt.my.to"
local PENDING_STORE = DataStoreService:GetDataStore("TMTKariyerBekleyen")
local TOPIC_NAME = "TMTKariyer"
local ACTIVE_TICK_SECONDS = 300 -- 5 dakikada bir aktiflik ödülü
local ACTIVE_XP = 15
local ACTIVE_PARA = 50

local function getBotKey(): string?
	local ok, secret = pcall(function()
		return HttpService:GetSecret("TMT_BOT_KEY")
	end)
	if ok and secret then
		return secret
	end
	return nil
end

local function apiRequest(method: string, path: string, bodyTable: { [string]: any }?)
	local key = getBotKey()
	if not key then
		return false, "TMT_BOT_KEY secret bulunamadi"
	end
	local ok, res = pcall(function()
		return HttpService:RequestAsync({
			Url = BASE_URL .. path,
			Method = method,
			Headers = {
				["Content-Type"] = "application/json",
				["x-api-key"] = key,
			},
			Body = bodyTable and HttpService:JSONEncode(bodyTable) or nil,
		})
	end)
	if not ok then
		return false, tostring(res)
	end
	if not res.Success then
		return false, ("HTTP %d"):format(res.StatusCode)
	end
	local decodeOk, decoded = pcall(function()
		return HttpService:JSONDecode(res.Body)
	end)
	if not decodeOk then
		return false, "JSON decode hatasi"
	end
	return true, decoded
end

-- Oyuncunun mevcut leaderstats'ına zarar vermeden değerleri yansıt
local function applyCareerToPlayer(player: Player, data: { [string]: any })
	if not player or not player.Parent or type(data) ~= "table" then
		return
	end

	local xp = tonumber(data.xp) or 0
	local seviye = tonumber(data.seviye) or 1
	local para = tonumber(data.para) or 0
	local kariyerPuani = tonumber(data.kariyerPuani) or 0
	local unvan = tostring(data.unvan or "Yeni Personel")

	player:SetAttribute("TMT_XP", xp)
	player:SetAttribute("TMT_Seviye", seviye)
	player:SetAttribute("TMT_Para", para)
	player:SetAttribute("TMT_KariyerPuani", kariyerPuani)
	player:SetAttribute("TMT_KariyerUnvan", unvan)

	local idari = data.idariKurul
	if type(idari) == "table" then
		player:SetAttribute("TMT_IdariUye", idari.uye == true)
		player:SetAttribute("TMT_IdariRol", tostring(idari.rol or ""))
		player:SetAttribute("TMT_IdariTabur", tostring(idari.tabur or ""))
	end

	-- Mevcut leaderstats varsa yalnızca eşleşen alanları güvenli güncelle
	local ls = player:FindFirstChild("leaderstats")
	if ls then
		for _, child in ipairs(ls:GetChildren()) do
			if child:IsA("IntValue") or child:IsA("NumberValue") then
				local low = string.lower(child.Name)
				if low == "para" or low == "tl" or low == "cash" or low == "money" then
					if para > child.Value then
						child.Value = para
					end
				elseif low == "xp" then
					child.Value = xp
				elseif low == "seviye" or low == "level" then
					child.Value = seviye
				end
			end
		end
	end
end

-- Bekleyen Discord / İdari Kurul ödüllerini DataStore'dan çekip uygula
local function drainPendingRewards(player: Player)
	if RunService:IsStudio() then
		-- Studio'da API Access kapalıysa hata fırlatmasın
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

	-- Bemsentara zaten bu ödülleri kaydetti; oyuncunun güncel kariyerini tazele
	local fetchOk, career = apiRequest("GET", "/api/tmt/kariyer/" .. tostring(player.UserId), nil)
	if fetchOk and type(career) == "table" then
		applyCareerToPlayer(player, career)
	end
end

-- Oyun içi XP / Para / Kariyer delta gönderimi
local function awardCareer(player: Player, xpDelta: number, paraDelta: number, tip: string?, sebep: string?)
	if not player or not player.Parent then
		return false
	end
	local ok, res = apiRequest("POST", "/api/tmt/kariyer/sync", {
		robloxId = tostring(player.UserId),
		xpDelta = math.floor(tonumber(xpDelta) or 0),
		paraDelta = math.floor(tonumber(paraDelta) or 0),
		tip = tip or "oyun",
		kaynak = "oyun",
		sebep = sebep or "Oyun ici aktiflik",
		nonce = HttpService:GenerateGUID(false),
	})
	if ok and type(res) == "table" and type(res.kariyer) == "table" then
		applyCareerToPlayer(player, res.kariyer)
		return true, res.kariyer
	end
	return false, res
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
		applyCareerToPlayer(player, data)
		return data
	end
	return {
		xp = player:GetAttribute("TMT_XP") or 0,
		seviye = player:GetAttribute("TMT_Seviye") or 1,
		para = player:GetAttribute("TMT_Para") or 0,
		kariyerPuani = player:GetAttribute("TMT_KariyerPuani") or 0,
		unvan = player:GetAttribute("TMT_KariyerUnvan") or "Yeni Personel",
	}
end

-- Diğer server scriptleri (eğitim, patrol, denetim, mağaza) için BindableFunction
local serverBindable = ServerStorage:FindFirstChild("TMTKariyerOdulVer")
if not serverBindable then
	serverBindable = Instance.new("BindableFunction")
	serverBindable.Name = "TMTKariyerOdulVer"
	serverBindable.Parent = ServerStorage
end

(serverBindable :: BindableFunction).OnInvoke = function(player: Player, xpDelta: number, paraDelta: number, tip: string?, sebep: string?)
	return awardCareer(player, xpDelta, paraDelta, tip, sebep)
end

-- MessagingService: Discord/İdari Kurul'dan canlı ödül gelince anında uygula
pcall(function()
	MessagingService:SubscribeAsync(TOPIC_NAME, function(msg)
		local ok, decoded = pcall(function()
			return HttpService:JSONDecode(msg.Data)
		end)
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
		-- 1) İlk girişte mevcut kariyeri + İdari Kurul bilgisini çek
		local ok, data = apiRequest("GET", "/api/tmt/kariyer/" .. tostring(player.UserId), nil)
		if ok and type(data) == "table" then
			applyCareerToPlayer(player, data)
		end
		-- 2) Bekleyen Discord / İdari Kurul ödüllerini uygula
		drainPendingRewards(player)

		-- 3) 5 dakikalık aktiflik XP + Para döngüsü
		while player.Parent do
			task.wait(ACTIVE_TICK_SECONDS)
			if not player.Parent then
				break
			end
			awardCareer(player, ACTIVE_XP, ACTIVE_PARA, "aktiflik", "5 dk oyun ici aktiflik")
		end
	end)
end

Players.PlayerAdded:Connect(onPlayerAdded)
for _, p in ipairs(Players:GetPlayers()) do
	onPlayerAdded(p)
end

// Eklenti yüklendiğinde veya tarayıcı başladığında alarmları kur ve ilk kontrolü yap
const I18N = {
  tr: {
    test_title: "Test bildirimi",
    test_message: "Bildirimler çalışıyor. Takip ettiğin bir yayıncı canlı yayına geçtiğinde böyle bir bildirim alacaksın.",
    test_live_title: "canlı yayına geçti!",
    test_channel_title: "için test bildirimi",
    now_live: "Kick'te şu anda yayında!",
    live_title: "canlı yayına geçti!",
    ended_title: "yayını bitirdi",
    ended_message: "Yayın sona erdi.",
    follow_menu: "Bu Kick kanalını takip et",
    follow_success: "Kanal takip listesine eklendi.",
    follow_exists: "Bu kanal zaten takip ediliyor.",
    follow_error: "Kanal eklenemedi. Kanal sayfasını ve bağlantınızı kontrol edin."
  },
  en: {
    test_title: "Test notification",
    test_message: "Notifications are working. You will receive a notification like this when a streamer you follow goes live.",
    test_live_title: "went live!",
    test_channel_title: "test notification for",
    now_live: "is live on Kick right now!",
    live_title: "went live!",
    ended_title: "ended the stream",
    ended_message: "The stream has ended.",
    follow_menu: "Follow this Kick channel",
    follow_success: "Channel added to your followed list.",
    follow_exists: "You already follow this channel.",
    follow_error: "Could not add channel. Check the channel page and your connection."
  }
};

chrome.runtime.onInstalled.addListener(() => {
  setupContextMenu().catch(console.error);
  setupAlarm();
  restoreAlarmGuarantee();
  checkStreamsAndSetBadge();
});

chrome.runtime.onStartup.addListener(() => {
  setupContextMenu().catch(console.error);
  setupAlarm();
  restoreAlarmGuarantee();
  checkStreamsAndSetBadge();
});

// Kontrol sıklığı seçenekleri (dakika)
const ALLOWED_INTERVALS = [1, 2, 5, 10];
const DEFAULT_INTERVAL_MINUTES = 1;

// Kaydedilmiş kontrol sıklığını okur; geçersizse varsayılana döner
async function getCheckInterval() {
  try {
    const data = await chrome.storage.local.get(["checkIntervalMinutes"]);
    const value = Number(data.checkIntervalMinutes);
    return ALLOWED_INTERVALS.includes(value) ? value : DEFAULT_INTERVAL_MINUTES;
  } catch (e) {
    console.error("Kontrol sıklığı okunamadı:", e);
    return DEFAULT_INTERVAL_MINUTES;
  }
}

// Alarm durumunu callback tabanlı okur (tüm tarayıcı sürümlerinde güvenli)
function getAlarm(name) {
  return new Promise((resolve) => {
    try {
      chrome.alarms.get(name, (alarm) => resolve(alarm || null));
    } catch (e) {
      resolve(null);
    }
  });
}

// Service worker her uyandığında alarmın hala kurulu ve doğru sıklıkta olduğundan emin ol
async function restoreAlarmGuarantee() {
  try {
    const alarm = await getAlarm("checkLiveStreams");
    const period = await getCheckInterval();
    if (!alarm || alarm.periodInMinutes !== period) {
      await setupAlarm();
    }
  } catch (e) {
    console.error("Alarm garantisi kurulamadı:", e);
    await setupAlarm();
  }
}

// Periyodik kontrol alarmını seçilen sıklıkta oluştur
async function setupAlarm() {
  const period = await getCheckInterval();
  try {
    await chrome.alarms.clear("checkLiveStreams");
  } catch (e) {
    console.warn("Eski alarm temizlenemedi:", e);
  }
  chrome.alarms.create("checkLiveStreams", { periodInMinutes: period });
}

// Ayarlardan kontrol sıklığı değiştirilirse alarmı hemen güncelle
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.lang) setupContextMenu().catch(console.error);
  if (changes.checkIntervalMinutes) {
    setupAlarm();
  }
});

// Alarm tetiklendiğinde otomatik çalış
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "checkLiveStreams") {
    checkStreamsAndSetBadge();
  }
});

// Pop-up açıldığında veya kanal eklendiğinde/silindiğinde gelen mesajları dinle
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "channelMutation") {
    mutateChannels(request.change)
      .then((result) => sendResponse({ result }))
      .catch((error) => {
        console.error("Kanal değişikliği kaydedilemedi:", error);
        sendResponse({ error: true });
      });
    return true;
  }
  if (request.action === "updateBadge") {
    checkStreamsAndSetBadge();
  }
  if (request.action === "testNotification") {
    sendTestNotification();
  }
  // "Şimdi Kontrol Et": kontrolü bekler ve özeti popup'a döndürür
  if (request.action === "checkNow") {
    checkStreamsAndSetBadge({ force: true })
      .then((summary) => sendResponse(summary || {}))
      .catch((e) => {
        console.error("Manuel kontrol hatası:", e);
        sendResponse({ error: true });
      });
    return true; // asenkron yanıt için kanalı açık tut
  }
});

// Bildirime tıklanınca yayını yeni sekmede aç ve bildirimi kaldır
chrome.notifications.onClicked.addListener((notificationId) => {
  const match = /^kick-(?:live|ended)-([a-z0-9_-]+)-\d+$/.exec(notificationId);
  if (!match) return;
  const channel = match[1];
  chrome.notifications.clear(notificationId);
  if (channel) {
    chrome.tabs.create({ url: `https://kick.com/${channel}` });
  }
});

// Saat, bildirim penceresi içinde mi (gece yarısı geçişini destekler, örn. 22-6)
function isInHourWindow(hour, startHour, endHour) {
  if (startHour === endHour) return true; // kısıt yok
  if (startHour < endHour) {
    return hour >= startHour && hour <= endHour;
  }
  return hour >= startHour || hour <= endHour;
}

// Rozet (badge) API'leri Firefox for Android'de desteklenmediği için
// güvenli çağrı için yardımcı fonksiyonlar
function setLiveBadge(text) {
  if (!chrome.action?.setBadgeText) return;
  chrome.action.setBadgeText({ text });
}

function setLiveBadgeColor(color) {
  if (!chrome.action?.setBadgeBackgroundColor) return;
  chrome.action.setBadgeBackgroundColor({ color });
}

function setLiveBadgeTextColor(color) {
  if (!chrome.action?.setBadgeTextColor) return;
  chrome.action.setBadgeTextColor({ color });
}

// Yayın durumlarını paralel (hızlı) sorgulayan, rozeti güncelleyen ve bildirim gönderen ana fonksiyon
const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 6000;
const MAX_CONCURRENT_REQUESTS = 6;
const CACHE_FRESH_MS = 20000;

// Kick API için yeniden denemeli fetch sarmalayıcı
async function fetchWithRetry(url, attempt = 1) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { cache: "no-store", signal: controller.signal });
    if (attempt < MAX_RETRIES && (response.status === 429 || response.status >= 500)) {
      await response.body?.cancel();
    } else {
      return response;
    }
  } catch (error) {
    if (attempt >= MAX_RETRIES) throw error;
  } finally {
    clearTimeout(timeoutId);
  }
  await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
  return fetchWithRetry(url, attempt + 1);
}

// Aynı anda ikinci bir tur başlatma: süren tur varsa onun sonucunu bekle
let checkInProgress = null;
let channelStateEpoch = 0;

function checkStreamsAndSetBadge(options = {}) {
  if (checkInProgress) return checkInProgress;
  checkInProgress = doCheckStreamsAndSetBadge(options).finally(() => {
    checkInProgress = null;
  });
  return checkInProgress;
}

async function doCheckStreamsAndSetBadge(options = {}) {
  const checkedAt = Date.now();
  const epoch = channelStateEpoch;
  try {
    const data = await chrome.storage.local.get(["channels", "liveStates", "notificationsEnabled", "notifyStartHour", "notifyEndHour", "mutedChannels", "channelCache", "lastCheckTime", "lastApiErrorCount", "mutedUntil", "notificationsPausedUntil", "notifyStreamEnd"]);
    const channels = data.channels || [];
    const liveStates = data.liveStates || {};
    const mutedChannels = channels.filter((name) => isChannelMuted(name, data));
    // Çok yakın zamanda yapılmış bir kontrolün tekrarı: ağa çıkmadan özeti döndür
    if (!options.force && typeof data.lastCheckTime === "number" && checkedAt - data.lastCheckTime < CACHE_FRESH_MS) {
      const liveCount = channels.filter((c) => liveStates[c]).length;
      if (liveCount > 0) {
        setLiveBadge(liveCount.toString());
        setLiveBadgeColor("#53FC18");
        setLiveBadgeTextColor("#000000");
      } else {
        setLiveBadge("");
      }
      return {
        total: channels.length,
        live: liveCount,
        errors: data.lastApiErrorCount || 0,
        muted: mutedChannels.filter((c) => channels.includes(c)).length,
        mutedLive: 0,
        lastCheckTime: data.lastCheckTime
      };
    }

    if (channels.length === 0) {
      setLiveBadge("");
      await chrome.storage.local.set({ lastCheckTime: checkedAt, lastApiErrorCount: 0 });
      return { total: 0, live: 0, errors: 0, muted: 0, lastCheckTime: checkedAt };
    }

    // Sınırlı eşzamanlılık: Cloudflare'i yormadan, kademeli bekleme olmadan hızlı çek
    const results = new Array(channels.length);
    let nextIndex = 0;
    async function fetchWorker() {
      while (nextIndex < channels.length) {
        const index = nextIndex++;
        const channel = channels[index];
        try {
          const response = await fetchWithRetry(`https://kick.com/api/v1/channels/${channel}`);
          if (response.ok) {
            const result = await response.json();
            if (!result?.user || !Object.hasOwn(result, "livestream")) {
              throw new Error("Geçersiz kanal yanıtı");
            }
            results[index] = { channel, ok: true, isLive: !!result.livestream, result };
            continue;
          }
          console.warn(`${channel} API yanıtı alınamadı: HTTP ${response.status}`);
        } catch (e) {
          console.error(`${channel} kontrol edilemedi:`, e?.name || typeof e, e?.message || e);
        }
        results[index] = { channel, ok: false, isLive: null, result: null };
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(MAX_CONCURRENT_REQUESTS, channels.length) }, fetchWorker)
    );

    if (epoch !== channelStateEpoch) return {};

    // Yeni eklenen/silinen kanallar ile bildirim ayarlarını ağ turundan sonra tekrar oku.
    const latest = await chrome.storage.local.get([
      "channels", "mutedChannels", "mutedUntil", "notificationsEnabled",
      "notificationsPausedUntil", "notifyStreamEnd", "notifyStartHour", "notifyEndHour"
    ]);
    const tracked = new Set(latest.channels || []);
    const canNotify = latest.notificationsEnabled !== false &&
      !(latest.notificationsPausedUntil > Date.now()) &&
      isInHourWindow(new Date().getHours(), latest.notifyStartHour ?? 0, latest.notifyEndHour ?? 23);
    const failureCount = results.filter((r) => !r.ok).length;
    const update = { lastCheckTime: checkedAt, lastApiErrorCount: failureCount };
    // Popup'ın aynı veriyi tekrar çekmemesi için kanal verisini cache'le
    const previousCache = data.channelCache || {};
    const channelCache = {};
    for (const item of results) {
      if (item.ok) {
        channelCache[item.channel] = { data: item.result, fetchedAt: checkedAt };
      } else if (previousCache[item.channel]?.data) {
        channelCache[item.channel] = previousCache[item.channel];
      }
    }
    update.channelCache = channelCache;
    if (failureCount > 0) {
      update.lastApiErrorTimestamp = checkedAt;
    }
    await queueChannelWrite(async () => {
      if (epoch !== channelStateEpoch) return;
      const current = await chrome.storage.local.get(["channels", "channelCache"]);
      update.channelCache = Object.fromEntries((current.channels || []).flatMap((name) => {
        const candidate = channelCache[name];
        const previous = current.channelCache?.[name];
        const entry = (previous?.fetchedAt || 0) > (candidate?.fetchedAt || 0) ? previous : candidate || previous;
        return entry ? [[name, entry]] : [];
      }));
      await chrome.storage.local.set(update);
    });

    if (epoch !== channelStateEpoch) return {};
    const newLiveStates = {};
    for (const item of results) {
      if (epoch !== channelStateEpoch) return {};
      if (!tracked.has(item.channel)) continue;
      // Sorgu başarısızsa eski durumu koru (yanlış bildirim engellenir)
      if (!item.ok) {
        newLiveStates[item.channel] = item.channel in liveStates ? liveStates[item.channel] : false;
        continue;
      }

      newLiveStates[item.channel] = item.isLive;

      // Susturulmuş kanallar listede canlı görünür ama bildirim göndermez.
      // Durum yine güncellenir; böylece susturma kaldırıldığında eski bildirim patlamaz.
      const isMuted = isChannelMuted(item.channel, latest);

      // Durumlar kapalıyken de güncellenir ki anahtar tekrar açıldığında
      // birikmiş yanlış bildirimler patlamasın
      if (item.isLive && liveStates[item.channel] === false && canNotify && !isMuted) {
        await notifyChannelLive(item.channel, item.result);
      }
      if (!item.isLive && liveStates[item.channel] === true &&
          latest.notifyStreamEnd === true && canNotify && !isMuted) {
        await notifyChannelEnded(item.channel, item.result);
      }
    }

    await queueChannelWrite(async () => {
      if (epoch !== channelStateEpoch) return;
      const current = await chrome.storage.local.get(["channels", "liveStates"]);
      const states = Object.fromEntries((current.channels || []).map((name) =>
        [name, newLiveStates[name] ?? current.liveStates?.[name] ?? false]));
      await chrome.storage.local.set({ liveStates: states });
    });

    const liveCount = results.reduce((acc, curr) => acc + (tracked.has(curr.channel) && (curr.ok ? curr.isLive : liveStates[curr.channel]) ? 1 : 0), 0);

    // Rozet metnini ve stilini güncelle
    if (liveCount > 0) {
      setLiveBadge(liveCount.toString());
      setLiveBadgeColor("#53FC18");
      setLiveBadgeTextColor("#000000");
    } else {
      setLiveBadge("");
    }

    const mutedLive = results.filter((r) => tracked.has(r.channel) && r.isLive === true && isChannelMuted(r.channel, latest)).length;

    return {
      total: channels.length,
      live: liveCount,
      errors: failureCount,
      muted: mutedChannels.filter((c) => channels.includes(c)).length,
      mutedLive: mutedLive,
      lastCheckTime: checkedAt
    };
  } catch (error) {
    console.error("Rozet güncelleme hatası:", error);
    return { error: true, lastCheckTime: checkedAt };
  }
}

// Bildirim sesi tercihleri: "system" (tarayıcı varsayılanı), "chime" (eklenti zili), "silent" (sessiz)
const SOUND_OPTIONS = ["system", "chime", "silent"];

async function getSoundPreference() {
  try {
    const data = await chrome.storage.local.get(["notificationSound"]);
    return SOUND_OPTIONS.includes(data.notificationSound) ? data.notificationSound : "system";
  } catch (e) {
    console.error("Bildirim sesi tercihi okunamadı:", e);
    return "system";
  }
}

// Eklentiye gömülü zil sesini çalar (yalnızca "chime" seçiliyken)
function playChime() {
  try {
    const audio = new Audio(chrome.runtime.getURL("sounds/notify.wav"));
    audio.volume = 0.85;
    const played = audio.play();
    if (played && typeof played.catch === "function") {
      played.catch((e) => console.warn("Zil sesi çalınamadı:", e?.message || e));
    }
  } catch (e) {
    console.warn("Zil sesi oluşturulamadı:", e);
  }
}

// Seçilen ses tercihine göre bildirim seçenekleri üretir
async function getSoundNotificationOptions() {
  const sound = await getSoundPreference();
  if (sound === "system") return {};
  // Sessiz modda ve zil sesinde sistem sesi kapatılır (zil sesi ayrıca çalınır)
  if (sound === "chime") playChime();
  return { silent: true };
}

// Ayarlar ekranındaki test butonu için örnek bildirim gösterir
async function sendTestNotification() {
  let iconUrl = "icon/icon.png";
  const lang = await chrome.storage.local.get(["lang"]).then((d) => d.lang || "tr");
  const i18n = I18N[lang] || I18N.tr;
  let title = i18n.test_title;
  let message = i18n.test_message;

  try {
    const data = await chrome.storage.local.get(["channels"]);
    const channels = data.channels || [];

    if (channels.length > 0) {
      const response = await fetchWithRetry(`https://kick.com/api/v1/channels/${channels[0]}`);
      if (response.ok) {
        const result = await response.json();
        const displayName = result.user?.display_name || result.user?.username || channels[0];
        title = result.livestream
          ? `${displayName} ${i18n.test_live_title}`
          : `${displayName} ${i18n.test_channel_title}`;
        message = result.livestream?.session_title || message;
      }
    }
  } catch (e) {
    console.error("Test verisi alınamadı:", e);
  }

  try {
    const soundOptions = await getSoundNotificationOptions();
    await chrome.notifications.create(`kick-test-${Date.now()}`, {
      type: "basic",
      iconUrl: iconUrl,
      title: title,
      message: message,
      ...soundOptions
    });
  } catch (e) {
    console.error("Test bildirimi gösterilemedi:", e);
  }
}

// Kanal canlı yayına geçtiğinde sistem bildirimi gösterir
async function notifyChannelLive(channel, result) {
  const lang = await chrome.storage.local.get(["lang"]).then((d) => d.lang || "tr");
  const i18n = I18N[lang] || I18N.tr;
  const displayName = result.user?.display_name || result.user?.username || channel;
  const streamTitle = result.livestream?.session_title || `${channel} ${i18n.now_live}`;

  let iconUrl = "icon/icon.png";

  try {
    const soundOptions = await getSoundNotificationOptions();
    await chrome.notifications.create(`kick-live-${channel}-${Date.now()}`, {
      type: "basic",
      iconUrl: iconUrl,
      title: `${displayName} ${i18n.live_title}`,
      message: streamTitle,
      ...soundOptions
    });
  } catch (e) {
    console.error("Bildirim gösterilemedi:", e);
  }
}

async function notifyChannelEnded(channel, result) {
  const data = await chrome.storage.local.get(["lang"]);
  const text = I18N[data.lang] || I18N.tr;
  const displayName = result.user?.display_name || result.user?.username || channel;
  try {
    await chrome.notifications.create(`kick-ended-${channel}-${Date.now()}`, {
      type: "basic",
      iconUrl: "icon/icon.png",
      title: `${displayName} ${text.ended_title}`,
      message: text.ended_message,
      ...await getSoundNotificationOptions()
    });
  } catch (error) {
    console.error("Yayın bitiş bildirimi gösterilemedi:", error);
  }
}

// Popup ve sağ tık menüsündeki kanal değişikliklerini sıraya al.
let channelWriteQueue = Promise.resolve();
function queueChannelWrite(write) {
  const pending = channelWriteQueue.then(write);
  channelWriteQueue = pending.catch(() => {});
  return pending;
}

function mutateChannels(change) {
  return queueChannelWrite(async () => {
    const data = await chrome.storage.local.get([
      "channels", "channelCache", "pinnedChannels", "mutedChannels", "mutedUntil", "liveStates"
    ]);
    const channels = data.channels || [];
    const name = change.name;
    if (change.type === "add") {
      const added = [];
      const cache = data.channelCache || {};
      for (const entry of change.entries) {
        if (!parseChannelName(entry.name) || !entry.data || channels.includes(entry.name)) continue;
        channels.push(entry.name);
        cache[entry.name] = { data: entry.data, fetchedAt: entry.fetchedAt };
        added.push(entry.name);
      }
      await chrome.storage.local.set({ channels, channelCache: cache });
      return added;
    }
    if (change.type === "cache") {
      const cache = data.channelCache || {};
      for (const [channel, entry] of Object.entries(change.entries)) {
        if (channels.includes(channel) && entry?.data &&
            entry.fetchedAt > (cache[channel]?.fetchedAt || 0)) cache[channel] = entry;
      }
      await chrome.storage.local.set({ channelCache: cache });
      return;
    }
    if (change.type === "remove") {
      const remaining = channels.filter((channel) => channel !== name);
      const cache = data.channelCache || {};
      const states = data.liveStates || {};
      const until = data.mutedUntil || {};
      delete cache[name];
      delete states[name];
      delete until[name];
      await chrome.storage.local.set({
        channels: remaining, channelCache: cache, liveStates: states, mutedUntil: until,
        pinnedChannels: (data.pinnedChannels || []).filter((channel) => channel !== name),
        mutedChannels: (data.mutedChannels || []).filter((channel) => channel !== name)
      });
      return;
    }
    if (change.type === "import") {
      channelStateEpoch++;
      await chrome.storage.local.set({
        ...change.data, channelCache: {}, liveStates: {}, lastCheckTime: 0
      });
      return;
    }
    if (!channels.includes(name)) return;
    if (change.type === "mute") {
      const until = data.mutedUntil || {};
      delete until[name];
      const muted = (data.mutedChannels || []).filter((channel) => channel !== name);
      if (change.duration === "forever") muted.push(name);
      else if ([15, 60, 240].includes(change.duration)) until[name] = Date.now() + change.duration * 60000;
      await chrome.storage.local.set({ mutedChannels: muted, mutedUntil: until });
    }
    if (change.type === "pin") {
      const pinned = data.pinnedChannels || [];
      await chrome.storage.local.set({
        pinnedChannels: pinned.includes(name) ? pinned.filter((channel) => channel !== name) : [...pinned, name]
      });
    }
  });
}

async function setupContextMenu() {
  if (!chrome.contextMenus) return;
  const data = await chrome.storage.local.get(["lang"]);
  const text = I18N[data.lang] || I18N.tr;
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: "follow-kick-channel", title: text.follow_menu, contexts: ["page", "link"],
    documentUrlPatterns: ["https://kick.com/*", "https://www.kick.com/*"]
  });
}

chrome.contextMenus?.onClicked.addListener((info) => {
  if (info.menuItemId === "follow-kick-channel") followFromContextMenu(info).catch(console.error);
});

async function followFromContextMenu(info) {
  const data = await chrome.storage.local.get(["lang"]);
  const text = I18N[data.lang] || I18N.tr;
  const name = parseChannelName(info.linkUrl || info.pageUrl || "");
  const result = name ? await validateChannel(name) : null;
  let message = text.follow_error;
  if (result && !result.error) {
    const added = await mutateChannels({ type: "add", entries: [result] });
    message = added.length ? text.follow_success : text.follow_exists;
    checkStreamsAndSetBadge();
  }
  await chrome.notifications.create("kick-follow-result", {
    type: "basic", iconUrl: "icon/icon.png", title: "Kick", message
  });
}

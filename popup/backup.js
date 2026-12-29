const BACKUP_KEYS = [
  "channels", "pinnedChannels", "mutedChannels", "mutedUntil", "lang", "theme",
  "notificationsEnabled", "notifyStreamEnd", "notifyStartHour", "notifyEndHour",
  "checkIntervalMinutes", "notificationSound", "showSuggestions", "dismissedSuggestions",
  "liveOnly", "notificationsPausedUntil"
];

function readBackup(parsed, current = {}) {
  const legacy = Array.isArray(parsed);
  if (!legacy && (!parsed || parsed.format !== "kick-notifier" || parsed.version !== 1 ||
      !parsed.settings || typeof parsed.settings !== "object" || Array.isArray(parsed.settings))) {
    throw new Error("Geçersiz yedek biçimi");
  }
  const source = legacy ? { channels: parsed } : parsed.settings;
  const channelList = (values) => {
    if (!Array.isArray(values) || values.some((value) => typeof value !== "string")) {
      throw new Error("Geçersiz kanal listesi");
    }
    const names = values.map((value) => parseChannelName(value.trim().replace(/^@/, "")));
    if (names.some((name) => !name)) throw new Error("Geçersiz kanal adı");
    return [...new Set(names)];
  };
  const channels = channelList(source.channels);
  const related = legacy ? current : source;
  const result = { channels };
  for (const key of ["pinnedChannels", "mutedChannels"]) {
    result[key] = channelList(related[key] || []).filter((name) => channels.includes(name));
  }
  const until = related.mutedUntil || {};
  if (!until || typeof until !== "object" || Array.isArray(until)) throw new Error("Geçersiz süreler");
  result.mutedUntil = {};
  for (const [name, timestamp] of Object.entries(until)) {
    if (!Number.isFinite(timestamp) || timestamp < 0) throw new Error("Geçersiz süre");
    if (channels.includes(name) && timestamp > Date.now()) result.mutedUntil[name] = timestamp;
  }
  if (legacy) return result;

  const validators = {
    lang: (value) => Object.hasOwn(I18N, value),
    theme: (value) => Object.hasOwn(THEMES, value),
    checkIntervalMinutes: (value) => [1, 2, 5, 10].includes(value),
    notificationSound: (value) => ["system", "chime", "silent"].includes(value),
    notifyStartHour: (value) => Number.isInteger(value) && value >= 0 && value <= 23,
    notifyEndHour: (value) => Number.isInteger(value) && value >= 0 && value <= 23,
    notificationsPausedUntil: (value) => Number.isFinite(value) && value >= 0
  };
  for (const key of ["notificationsEnabled", "notifyStreamEnd", "showSuggestions", "liveOnly"]) {
    validators[key] = (value) => typeof value === "boolean";
  }
  for (const [key, validate] of Object.entries(validators)) {
    if (!Object.hasOwn(source, key)) continue;
    if (!validate(source[key])) throw new Error("Geçersiz ayar: " + key);
    result[key] = source[key];
  }
  if (Object.hasOwn(source, "dismissedSuggestions")) {
    result.dismissedSuggestions = channelList(source.dismissedSuggestions);
  }
  return result;
}

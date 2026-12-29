function parseChannelName(value) {
  let name = value.toLowerCase();
  if (/^(https?:\/\/|(?:www\.)?kick\.com\/)/.test(name)) {
    try {
      const url = new URL(name.includes("://") ? name : "https://" + name);
      if (!["https:", "http:"].includes(url.protocol) ||
          !["kick.com", "www.kick.com"].includes(url.hostname) ||
          url.username || url.password || url.port ||
          !/^\/[^/]+\/?$/.test(url.pathname)) return null;
      name = url.pathname.replace(/^\/|\/$/g, "");
    } catch {
      return null;
    }
  }
  return /^[a-z0-9_-]+$/.test(name) ? name : null;
}

async function validateChannel(name) {
  try {
    const response = await fetch(
      `https://kick.com/api/v1/channels/${encodeURIComponent(name)}`,
      { cache: "no-store", signal: AbortSignal.timeout(6000) }
    );
    if (response.status === 404) return { name, error: "channel_not_found" };
    if (!response.ok) return { name, error: "channel_check_failed" };
    const data = await response.json();
    if (!data || typeof data.slug !== "string" || data.slug.toLowerCase() !== name ||
        !data.user || !Object.hasOwn(data, "livestream")) {
      return { name, error: "channel_check_failed" };
    }
    return { name, data, fetchedAt: Date.now() };
  } catch {
    return { name, error: "channel_check_failed" };
  }
}


// Kalıcı susturma ile süresi henüz dolmamış susturmayı birlikte değerlendir.
function isChannelMuted(name, data, now = Date.now()) {
  return (data.mutedChannels || []).includes(name) ||
    (Number.isFinite(data.mutedUntil?.[name]) && data.mutedUntil[name] > now);
}

function streamStartDate(livestream) {
  const value = livestream?.start_time || livestream?.created_at || livestream?.startTime;
  if (!value) return null;
  let timestamp = String(value).replace(" ", "T");
  // Kick'in saat dilimi içermeyen API tarihleri UTC olarak yorumlanır.
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(timestamp)) timestamp += "Z";
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? null : date;
}

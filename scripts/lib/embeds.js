/**
 * Generic video-embed resolver used by the sync when a source's own plugin returns no playable link.
 * Turns an episode/movie page into direct, in-app playable links (HLS/MP4) by following:
 *   - <iframe>/data-* embeds and "qesen"-style server lists (base64 JSON "post" param, used by Krmzi & co.)
 *   - XFileSharing-style hosts whose player config is hidden in eval(function(p,a,c,k,e,d)...) packed JS
 * Never returns web pages: only URLs that point at .m3u8 / .mp4 media.
 */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// server name -> embed URL template ({id} = server id), as used by qesen.net/krmzi player pages
const QESEN_SERVERS = {
  "arab hd": "https://arabhd.onl/embed-{id}.html",
  "estream": "https://arabveturk.com/embed-{id}.html",
  "box": "https://youdboox.com/embed-{id}.html",
  "now": "https://extreamnow.org/embed-{id}.html",
  "red hd": "https://iplayerhls.com/e/{id}",
  "pro hd": "https://w.larhu.website/play.php?id={id}",
};

function encodeHeaderUrl(url) {
  const s = String(url || "");
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) continue;
    if (code <= 0x7e) {
      out += s[i];
      continue;
    }
    let run = "";
    while (i < s.length && s.charCodeAt(i) > 0x7f) {
      run += s[i];
      i++;
    }
    i--;
    out += encodeURIComponent(run).toUpperCase();
  }
  return out;
}

async function fetchText(url, referer, timeoutMs = 12000) {
  try {
    const res = await fetch(encodeHeaderUrl(url), {
      headers: Object.assign({ "User-Agent": UA, Accept: "text/html,*/*" }, referer ? { Referer: encodeHeaderUrl(referer) } : {}),
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return { text: await res.text(), url: res.url || url };
  } catch (_) { return null; }
}

/** Dean Edwards' p,a,c,k,e,d unpacker (no eval). */
function unpack(source) {
  const m = source.match(/}\s*\(\s*(['"])((?:\\\1|(?!\1)[\s\S])*)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])((?:\\\5|(?!\5)[\s\S])*)\5\.split\(['"]\|['"]\)/);
  if (!m) return "";
  let p = m[2].replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  const a = parseInt(m[3], 10), c = parseInt(m[4], 10), k = m[6].split("|");
  const enc = (n) => (n < a ? "" : enc(Math.floor(n / a))) + ((n = n % a) > 35 ? String.fromCharCode(n + 29) : n.toString(36));
  const dict = {};
  for (let i = c - 1; i >= 0; i--) dict[enc(i)] = k[i] || enc(i);
  return p.replace(/\b\w+\b/g, (w) => (Object.prototype.hasOwnProperty.call(dict, w) ? dict[w] : w));
}

function unpackAll(html) {
  let out = "";
  const re = /eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*[dr]\s*\)[\s\S]*?\.split\(['"]\|['"]\)[^)]*\)\)/g;
  let m;
  while ((m = re.exec(html)) !== null) out += "\n" + unpack(m[0]);
  return out;
}

function mediaUrlsIn(text) {
  const found = [];
  const re = /((?:https?:)?\/\/[^"'\s<>\\]+?\.(?:m3u8|mp4)(?:\?[^"'\s<>\\]*)?)/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const u = m[1].replace(/&amp;/g, "&").replace(/^\/\//, "https://");
    if (!/\/(?:ads?|vast|preroll|trailer|teaser|promo)\b|\/uploads\/v\.mp4|media-imdb\.com|youtube\.com|youtu\.be/i.test(u) && !found.includes(u)) found.push(u);
  }
  return found;
}

function abs(href, base) {
  try { return new URL(href.replace(/&amp;/g, "&"), base).toString(); } catch (_) { return null; }
}

function isNonEmbedAsset(u) {
  return /\.(?:webp|jpg|jpeg|png|gif|svg|ico|css|js|woff2?|ttf)(?:[?#]|$)|\/wp-content\/(?:uploads|themes|plugins)\/|(?:a-ads\.com|cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|iconscout\.com|googletagmanager|googlesyndication|doubleclick|facebook\.com\/plugins|disqus)/i.test(String(u || ""));
}

function unwrapBase64ParamUrl(u) {
  const m = String(u || "").match(/[?&](?:url|id)=(aHR0cHM[A-Za-z0-9+/=%_-]+)/);
  if (!m) return null;
  try {
    const raw = decodeURIComponent(m[1]).replace(/-/g, "+").replace(/_/g, "/");
    const dec = Buffer.from(raw, "base64").toString("utf8").trim();
    if (/^https?:\/\//i.test(dec)) return dec;
  } catch (_) {}
  return null;
}

/** Candidate embed URLs found on a watch page. */
function embedsIn(html, pageUrl) {
  const out = [];
  const push = (u) => {
    if (!u) return;
    const unwrapped = unwrapBase64ParamUrl(u);
    if (unwrapped) { push(unwrapped); return; }
    const a = abs(u, pageUrl);
    if (a && /^https?:/i.test(a) && !isNonEmbedAsset(a) && !out.includes(a)) out.push(a);
  };
  let m;
  const ifr = /<iframe[^>]+(?:data-src|src)=["']([^"']+)["']/gi;
  while ((m = ifr.exec(html)) !== null) if (!/youtube|youtu\.be|about:blank/i.test(m[1])) push(m[1]);
  // loadIframe(this, 'https://...') (EGYBET & co.)
  const loadIfr = /loadIframe\s*\([^,]+,\s*["'](https?:\/\/[^"']+)["']\)/gi;
  while ((m = loadIfr.exec(html)) !== null) push(m[1]);
  // Reversed-base64 data-link (TukTukcima & co.)
  const revLink = /data-link=["']([^"']+)["']/gi;
  while ((m = revLink.exec(html)) !== null) {
    const rev = m[1].split("&")[0].split("").reverse().join("");
    const bIdx = rev.indexOf("aHR0cHM6");
    if (bIdx !== -1) {
      try {
        const dec = Buffer.from(rev.slice(bIdx), "base64").toString("utf8").trim();
        if (/^https?:\/\//i.test(dec)) push(dec);
      } catch (_) {}
    }
  }
  const data = /data-(?:src|url|embed|link|server|iframe|watch|video)[\w-]*=["'](https?:\/\/[^"']+)["']/gi;
  while ((m = data.exec(html)) !== null) push(m[1]);
  // base64 embed lists in page JSON, e.g. LodyNet  PostData.ServersWatch = [{"Embed":"aHR0cHM6Ly8..."}]
  const b64 = /"(?:Embed|embed|EmbedUrl|url)"\s*:\s*"([A-Za-z0-9+/=\\]{16,})"/g;
  while ((m = b64.exec(html)) !== null) {
    try {
      const d = Buffer.from(m[1].replace(/\\\//g, "/"), "base64").toString("utf8").trim();
      if (/^(?:https?:)?\/\//i.test(d)) push(d.replace(/^\/\//, "https://"));
    } catch (_) {}
  }
  // plain links to video hosts (embed/download pages), e.g. FullMatchShows
  let pageHost = ""; try { pageHost = new URL(pageUrl).hostname; } catch (_) {}
  const hostLink = /href=["'](https?:\/\/[^"']+\/(?:e|d|v|f|embed|embed-[^"'/]+)\/?[A-Za-z0-9_-]*[^"']*)["']/gi;
  while ((m = hostLink.exec(html)) !== null) {
    try {
      const u = new URL(m[1]);
      if (u.hostname === pageHost || /facebook|twitter|whatsapp|telegram|pinterest|google|youtube|wp-content/i.test(u.hostname + u.pathname)) continue;
      push(u.toString().replace(/\/d\/([A-Za-z0-9]+).*$/, "/e/$1"));
    } catch (_) {}
  }
  // qesen-style player link: ?post=<base64 JSON {servers:[{name,id}]}>
  const q = /href=["']([^"']*[?&]post=([A-Za-z0-9+/=%]+)[^"']*)["']/gi;
  while ((m = q.exec(html)) !== null) {
    try {
      const json = JSON.parse(Buffer.from(decodeURIComponent(m[2]), "base64").toString("utf8"));
      for (const s of (json.servers || [])) {
        const tpl = QESEN_SERVERS[String(s.name || "").toLowerCase().trim()];
        if (tpl && s.id) push(tpl.replace("{id}", encodeURIComponent(String(s.id))));
      }
      push(m[1]);
    } catch (_) {}
  }
  return out;
}

/** Resolve one embed page to media links. */
function randomToken(n) {
  const c = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let s = ""; for (let i = 0; i < n; i++) s += c[Math.floor(Math.random() * c.length)];
  return s;
}

/** DoodStream family (dood, playmogo, ds2play ...): /pass_md5/ handshake -> direct MP4. */
async function resolveDood(page) {
  const m = page.text.match(/\/pass_md5\/[^'"\s]+/);
  if (!m) return [];
  const origin = new URL(page.url).origin;
  const base = await fetchText(origin + m[0], page.url);
  if (!base || !/^https?:\/\//.test(base.text.trim())) return [];
  const token = m[0].split("/").pop();
  const url = base.text.trim() + randomToken(10) + "?token=" + token + "&expiry=" + Date.now();
  return [{ url, host: new URL(page.url).hostname, headers: { "User-Agent": UA, Referer: origin + "/" } }];
}

async function resolveEmbed(url, referer) {
  const page = await fetchText(url, referer);
  if (!page) return [];
  const dood = await resolveDood(page);
  if (dood.length) return dood;
  const text = page.text + unpackAll(page.text);
  let media = mediaUrlsIn(text);
  if (media.length === 0) {
    // one more hop for wrapper pages (e.g. qesen list -> iframe)
    for (const inner of embedsIn(page.text, page.url).slice(0, 3)) {
      if (inner === url) continue;
      const p2 = await fetchText(inner, page.url);
      if (!p2) continue;
      media = mediaUrlsIn(p2.text + unpackAll(p2.text));
      if (media.length) { url = p2.url; break; }
    }
  }
  const originNoSlash = (() => { try { return new URL(url).origin; } catch (_) { return undefined; } })();
  const origin = originNoSlash ? originNoSlash + "/" : undefined;
  const hdrs = Object.assign({ "User-Agent": UA }, origin ? { Referer: origin, Origin: originNoSlash } : {});
  return media.map((u) => ({ url: u, host: (() => { try { return new URL(url).hostname; } catch (_) { return ""; } })(), headers: hdrs }));
}

/** Page URL -> direct media links (max `limit` embeds tried). */
const lastReason = new Map(); // pageUrl -> why nothing was found (diagnostics in data/health.json)
async function resolvePage(pageUrl, limit = 4) {
  const page = await fetchText(pageUrl);
  if (!page) { lastReason.set(pageUrl, "page-unreachable"); return []; }
  let combinedHtml = page.text;
  let direct = mediaUrlsIn(combinedHtml + unpackAll(combinedHtml)).map((u) => ({ url: u, host: "", headers: { "User-Agent": UA, Referer: new URL(page.url).origin + "/" } }));
  if (direct.length) return direct;
  // Follow intermediate /watch/... sub-pages (e.g. Aflaam /watch/<id>/<movieId>/<slug>)
  const watchSub = page.text.match(/<a[^>]*href=["'](https?:\/\/[^"']*\/watch\/(?:[^"'?#]+))["']/i);
  if (watchSub && watchSub[1] && watchSub[1] !== page.url) {
    const wPage = await fetchText(watchSub[1], page.url);
    if (wPage) {
      combinedHtml = wPage.text + "\n" + combinedHtml;
      direct = mediaUrlsIn(wPage.text + unpackAll(wPage.text)).map((u) => ({ url: u, host: "", headers: { "User-Agent": UA, Referer: encodeHeaderUrl(wPage.url) } }));
      if (direct.length) return direct;
    }
  }
  const out = [];
  const cands = embedsIn(combinedHtml, page.url);
  if (!cands.length) lastReason.set(pageUrl, "no-embeds");
  else lastReason.set(pageUrl, "embeds-failed:" + [...new Set(cands.map((c) => { try { return new URL(c).hostname; } catch (_) { return "?"; } }))].slice(0, 4).join(","));
  for (const e of cands.slice(0, Math.max(limit, 8))) {
    const r = await resolveEmbed(e, page.url);
    for (const x of r) if (!out.some((o) => o.url === x.url)) out.push(x);
    if (out.length >= 3) break;
  }
  return out;
}

/** Validates that a candidate stream URL is well-formed and points to a real host (rejects junk like https://vid10.0). */
function isValidStreamUrl(u) {
  if (typeof u !== "string" || !/^https?:\/\//i.test(u)) return false;
  try {
    const parsed = new URL(u);
    const host = parsed.hostname.toLowerCase();
    return /\.[a-z]{2,}$/.test(host) || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  } catch (_) {
    return false;
  }
}

/** Extracts the expiry timestamp (ms) embedded in common signed stream URLs, or null if unknown. */
function extractExpiryMs(u) {
  const s = String(u || "");
  // XFileSharing HLS: ?s=<start_unix>&e=<ttl_seconds>
  const xfs = s.match(/[?&]s=(\d{9,10})(?:&|$)/i);
  const ttl = s.match(/[?&]e=(\d{2,7})(?:&|$)/i);
  if (xfs && ttl) return (parseInt(xfs[1], 10) + parseInt(ttl[1], 10)) * 1000;
  // Akwam / Aflaam signed download paths: /download/<unix_expiry>/<hash>/...
  const dl = s.match(/\/download\/(\d{9,10})\//i);
  if (dl) return parseInt(dl[1], 10) * 1000;
  // Query expiry params: ?expires=<unix>, ?exp=<unix>, ?Expires=<unix>, ?expiry=<unix_or_ms>
  const q = s.match(/[?&](?:expires|exp|expiry)=(\d{9,13})(?:&|$)/i);
  if (q) {
    const n = parseInt(q[1], 10);
    return n > 1e12 ? n : n * 1000;
  }
  return null;
}

/** True when a signed URL is already expired or within bufferMs (default 30 min) of expiring. */
function isExpired(u, nowMs = Date.now(), bufferMs = 30 * 60 * 1000) {
  const exp = extractExpiryMs(u);
  return exp !== null && exp <= nowMs + bufferMs;
}

/**
 * True for CDNs that bind stream tokens to the scraper's IP or short session.
 * These links fail with mpv error -13 when served statically from addon/stream/ to a different user IP,
 * so they must be resolved live on the user's device by the Nuvio JS Plugin.
 */
function isIpBound(u) {
  const s = String(u || "");
  if (/(?:vkuser\.net|vk-cdn\.net|okcdn\.ru|vixsrc\.to|\/pass_md5\/)/i.test(s)) return true;
  if (/ukrcdn\.xyz\/.*[?&]token=/i.test(s)) return true;
  if (/[?&]i=(?!0\.0(?:\b|&))\d{1,3}\.\d{1,3}/i.test(s)) return true;
  return false;
}

/** Links carrying an expiry/signature must be refreshed often. */
function isExpiring(u) {
  return extractExpiryMs(u) !== null || /[?&](?:e|exp|expires|Expires|token|t|s|sig|signature|hash|md5)=/i.test(String(u)) || /\/download\/\d{9,10}\//i.test(String(u));
}

module.exports = { lastReason, unpack, unpackAll, mediaUrlsIn, embedsIn, resolveEmbed, resolvePage, isValidStreamUrl, extractExpiryMs, isExpired, isIpBound, isExpiring, QESEN_SERVERS };

/**
 * EgyBeest | ايجي بيست - Nuvio JS Provider
 * Repository: https://github.com/SafaaSalam/Arabic-Nuvio
 *
 * Compatible with:
 * - NuvioTV (QuickJS 1.0.5)
 * - NuvioMobile (QuickJS 1.0.15)
 */

var DEFAULT_MAIN_URL = "https://egybeest.com";
var FALLBACK_URLS = ["https://egybeest.com", "https://www.egybeest.com"];
var DEFAULT_TMDB_API_KEY = "8265bd1679663a7ea12ac168da84d2e8";
var PROVIDER_ID = "egybeest";
var PROVIDER_NAME = "EgyBeest | ايجي بيست";
var CUSTOM_PREFIX = "egybeest_";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function getSettings() {
  return (typeof globalThis !== "undefined" && globalThis.SCRAPER_SETTINGS) ? (globalThis.SCRAPER_SETTINGS || {}) : {};
}

function getTmdbKey() {
  if (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY && String(globalThis.TMDB_API_KEY).trim()) {
    return String(globalThis.TMDB_API_KEY).trim();
  }
  return DEFAULT_TMDB_API_KEY;
}

function encodeHeaderUrl(url) {
  var s = String(url || "");
  if (!s) return s;
  var out = "";
  for (var i = 0; i < s.length; i++) {
    var code = s.charCodeAt(i);
    if (code < 0x20 || code === 0x7F) continue;
    if (code <= 0x7E) {
      out += s.charAt(i);
      continue;
    }
    var run = "";
    while (i < s.length && s.charCodeAt(i) > 0x7F) {
      run += s.charAt(i);
      i++;
    }
    i--;
    out += encodeURIComponent(run).toUpperCase();
  }
  return out;
}

function safeHeaders(obj) {
  var out = {};
  if (!obj) return out;
  var keys = Object.keys(obj);
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (obj[k] == null) continue;
    out[k] = typeof obj[k] === "string" ? encodeHeaderUrl(obj[k]) : obj[k];
  }
  return out;
}

function decodeIdSlug(slug) {
  var pct = String(slug).replace(/~([0-9a-fA-F]{2})/g, "%$1");
  try { return decodeURIComponent(pct); } catch (e) { return pct; }
}

function fetchWithTimeout(url, options, timeoutMs) {
  var safeUrl = encodeHeaderUrl(url);
  var opts = options || {};
  var ms = timeoutMs || 4500;
  if (typeof AbortController === "undefined") {
    return Promise.race([
      fetch(safeUrl, opts),
      new Promise(function (_, reject) { setTimeout(function () { reject(new Error("Timeout")); }, ms); })
    ]);
  }
  var controller = new AbortController();
  var timer = setTimeout(function () {
    try { controller.abort(); } catch (e) {}
  }, ms);
  var reqOpts = Object.assign({}, opts, { signal: controller.signal });
  return fetch(safeUrl, reqOpts).then(
    function (res) { clearTimeout(timer); return res; },
    function (err) { clearTimeout(timer); throw err; }
  );
}

function settleFast(promises, graceMs, maxMs) {
  if (!promises || promises.length === 0) return Promise.resolve([]);
  var gMs = graceMs || 1000;
  var mMs = maxMs || 4200;
  return new Promise(function (resolve) {
    var results = new Array(promises.length);
    var settled = 0;
    var done = false;
    var graceTimer = null;
    function finish() {
      if (done) return;
      done = true;
      if (graceTimer) clearTimeout(graceTimer);
      clearTimeout(hardTimer);
      var out = [];
      for (var i = 0; i < results.length; i++) {
        var r = results[i];
        if (Array.isArray(r)) {
          for (var j = 0; j < r.length; j++) out.push(r[j]);
        } else if (r) {
          out.push(r);
        }
      }
      resolve(out);
    }
    var hardTimer = setTimeout(finish, mMs);
    for (var i = 0; i < promises.length; i++) {
      (function (idx) {
        Promise.resolve(promises[idx]).then(function (val) {
          results[idx] = val;
          var hasData = Array.isArray(val) ? val.length > 0 : Boolean(val);
          if (hasData && !graceTimer && !done) graceTimer = setTimeout(finish, gMs);
        }).catch(function () {}).finally(function () {
          settled++;
          if (settled >= promises.length) finish();
        });
      })(i);
    }
  });
}

async function safeTextFetch(url, options) {
  try {
    var opts = options || {};
    var headers = safeHeaders(Object.assign({
      "User-Agent": USER_AGENT,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    }, opts.headers || {}));
    var res = await fetchWithTimeout(url, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body
    }, opts.timeoutMs || 7000);
    if (!res || !res.ok || res.status === 0) return null;
    var cookie = "";
    try {
      if (res.headers && typeof res.headers.getSetCookie === "function") {
        cookie = res.headers.getSetCookie().map(function (c) { return c.split(";")[0]; }).join("; ");
      } else if (res.headers && typeof res.headers.get === "function") {
        var sc = res.headers.get("set-cookie");
        if (sc) cookie = sc.split(",").map(function (c) { return c.trim().split(";")[0]; }).join("; ");
      }
    } catch (e) {}
    return { text: await res.text(), url: res.url || url, cookie: cookie };
  } catch (e) {
    return null;
  }
}

async function safeJsonFetch(url, options) {
  try {
    var opts = options || {};
    var headers = safeHeaders(Object.assign({
      "User-Agent": USER_AGENT,
      "Accept": "application/json,text/plain,*/*"
    }, opts.headers || {}));
    var res = await fetchWithTimeout(url, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body
    }, opts.timeoutMs || 7000);
    if (!res || !res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
}

function unpackDeanEdwards(evalText) {
  try {
    var m = evalText.match(/}\s*\(\s*(['"])([\s\S]*?)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])([\s\S]*?)\5\.split\(['"]\|['"]\)/);
    if (!m) return null;
    var p = m[2], a = parseInt(m[3], 10), c = parseInt(m[4], 10), k = m[6].split("|");
    var chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
    function toBase(num, radix) {
      if (num === 0) return "0";
      var n = num, out = "";
      while (n > 0) { out = chars[n % radix] + out; n = Math.floor(n / radix); }
      return out;
    }
    var dict = {};
    for (var i = 0; i < c; i++) {
      var key = toBase(i, a);
      dict[key] = (i < k.length && k[i]) ? k[i] : key;
    }
    return p.replace(/\b\w+\b/g, function (w) { return dict[w] !== undefined ? dict[w] : w; });
  } catch (e) {
    return null;
  }
}

function detectQuality(url, ctx) {
  var s = String(ctx || "") + " " + String(url || "");
  if (/2160p|4k|uhd/i.test(s)) return "2160p";
  if (/1080p|fhd/i.test(s)) return "1080p";
  if (/720p|\bhd\b/i.test(s)) return "720p";
  if (/480p|\bsd\b/i.test(s)) return "480p";
  if (/360p/i.test(s)) return "360p";
  return "720p";
}

function isJunkMediaUrl(u) {
  var s = String(u || "").toLowerCase();
  if (s.indexOf("http") !== 0) return true;
  if (/media-imdb\.com|youtube\.com|youtu\.be|doubleclick|googlesyndication/i.test(s)) return true;
  if (/\/(?:ads?|vast|preroll|trailer|teaser|promo|sample)\b/i.test(s)) return true;
  if (/\.(?:jpg|jpeg|png|webp|svg|gif|vtt|srt|css|js)(?:\?|$)/i.test(s)) return true;
  return false;
}

async function resolveMainUrl() {
  var s = getSettings();
  var domain = (s.domain && String(s.domain).trim()) ? String(s.domain).trim() : DEFAULT_MAIN_URL;
  return domain.replace(/\/+$/, "");
}

async function resolveTargetInfo(rawId, mediaType) {
  var idStr = String(rawId || "").trim();
  if (idStr.indexOf(CUSTOM_PREFIX) === 0) {
    var slug = decodeIdSlug(idStr.slice(CUSTOM_PREFIX.length).replace(/__/g, "/")).replace(/^\/+/, "");
    return { customSlug: slug, titles: [] };
  }
  var normalizedType = (String(mediaType || "movie").toLowerCase() === "movie") ? "movie" : "tv";
  var tmdbKey = getTmdbKey();
  var cleanId = idStr.replace(/^(?:tmdb:|movie:|series:|tv:)/i, "").split(":")[0].trim();
  var tmdbId = null;

  if (/^tt\d+$/i.test(cleanId)) {
    var findData = await safeJsonFetch("https://api.themoviedb.org/3/find/" + cleanId + "?api_key=" + tmdbKey + "&external_source=imdb_id");
    if (findData) {
      var list = (normalizedType === "movie")
        ? (findData.movie_results && findData.movie_results.length ? findData.movie_results : findData.tv_results)
        : (findData.tv_results && findData.tv_results.length ? findData.tv_results : findData.movie_results);
      if (list && list.length > 0) tmdbId = String(list[0].id);
    }
  } else if (/^\d+$/.test(cleanId)) {
    tmdbId = cleanId;
  }

  if (!tmdbId) return { titles: [] };
  var details = await safeJsonFetch("https://api.themoviedb.org/3/" + normalizedType + "/" + tmdbId + "?api_key=" + tmdbKey);
  if (!details) return { titles: [] };

  var titles = [];
  var en = details.title || details.name;
  var orig = details.original_title || details.original_name;
  if (en && titles.indexOf(en) === -1) titles.push(en);
  if (orig && titles.indexOf(orig) === -1) titles.push(orig);
  return { titles: titles };
}

function pickSearchResult(html, baseUrl, mediaType, season, episode) {
  var cardRe = /<a[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*show-card[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
  var m;
  var isMovie = String(mediaType || "movie").toLowerCase() === "movie";
  var fallback = null;
  var epRe = episode != null ? new RegExp("(?:الحلقة|حلقة|ep(?:isode)?)\\s*0*" + episode + "(?!\\d)", "i") : null;
  while ((m = cardRe.exec(html)) !== null) {
    var href = m[1].indexOf("http") === 0 ? m[1] : (baseUrl + "/" + m[1].replace(/^\/+/, ""));
    if (isMovie && /\/film\//i.test(href)) return href;
    if (!isMovie && /\/(?:episode|series)\//i.test(href)) {
      if (epRe && epRe.test(decodeURIComponent(href) + " " + m[2])) return href;
      if (!fallback) fallback = href;
    }
    if (!fallback) fallback = href;
  }
  return fallback;
}

async function extractMediaFromEmbed(embUrl, referer, label) {
  var out = [];
  var res = await safeTextFetch(embUrl, { headers: { Referer: referer }, timeoutMs: 3500 });
  if (!res || !res.text) return out;
  var html = res.text.replace(/\\\//g, "/");
  var finalUrl = res.url || embUrl;

  var evalBlocks = html.match(/eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*[dr]\s*\)[\s\S]{1,20000}/gi) || [];
  for (var eb = 0; eb < evalBlocks.length; eb++) {
    var unp = unpackDeanEdwards(evalBlocks[eb]);
    if (unp) {
      var um = unp.match(/https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)[^\s"'<>\\]*/gi) || [];
      for (var k = 0; k < um.length; k++) {
        if (!isJunkMediaUrl(um[k])) out.push({ url: um[k], referer: finalUrl, label: label });
      }
    }
  }

  var dm = html.match(/https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)[^\s"'<>\\]*/gi) || [];
  for (var j = 0; j < dm.length; j++) {
    if (!isJunkMediaUrl(dm[j])) out.push({ url: dm[j], referer: finalUrl, label: label });
  }
  return out;
}

async function resolveWatchPage(watchUrl, referer, baseUrl) {
  var wRes = await safeTextFetch(watchUrl, { headers: { Referer: referer }, timeoutMs: 4500 });
  if (!wRes || !wRes.text) return [];
  var wHtml = wRes.text;
  var finalWatch = wRes.url || watchUrl;

  var keyM = wHtml.match(/const\s+watchResolveKey\s*=\s*"([^"]+)"/);
  var csrfM = wHtml.match(/const\s+csrfToken\s*=\s*"([^"]+)"/);
  var resolveM = wHtml.match(/const\s+resolveUrl\s*=\s*"([^"]+)"/);
  var tokens = [];
  var tokRe = /data-token="([^"]+)"/g;
  var tm;
  while ((tm = tokRe.exec(wHtml)) !== null) {
    if (tokens.indexOf(tm[1]) === -1) tokens.push(tm[1]);
  }
  if (!keyM || !csrfM || tokens.length === 0) return [];

  var resolveEndpoint = resolveM ? resolveM[1].replace(/\\\//g, "/") : (baseUrl + "/watch/resolve");
  var hdrs = {
    "Accept": "application/json",
    "Content-Type": "application/json",
    "X-CSRF-TOKEN": csrfM[1],
    "X-Requested-With": "XMLHttpRequest",
    "Referer": finalWatch,
    "Origin": baseUrl
  };
  if (wRes.cookie) hdrs.Cookie = wRes.cookie;

  // Pipeline resolve -> mirror -> embed in one parallel wave with early settlement
  return settleFast(tokens.slice(0, 6).map(function (tok, idx) {
    return safeJsonFetch(resolveEndpoint, {
      method: "POST",
      headers: hdrs,
      body: JSON.stringify({ key: keyM[1], token: tok }),
      timeoutMs: 3200
    }).then(function (j) {
      if (!j || !j.url) return [];
      var mu = j.url.indexOf("http") === 0 ? j.url : (baseUrl + "/" + j.url.replace(/^\/+/, ""));
      return safeTextFetch(mu, {
        headers: wRes.cookie ? { Referer: finalWatch, Cookie: wRes.cookie } : { Referer: finalWatch },
        timeoutMs: 3200
      }).then(function (mr) {
        if (!mr || !mr.text) return [];
        var ifrM = mr.text.match(/<iframe[^>]*src=["']([^"']+)["']/i);
        if (!ifrM || !ifrM[1]) return [];
        return extractMediaFromEmbed(ifrM[1], mr.url || mu, "Server " + (idx + 1));
      });
    }).catch(function () { return []; });
  }), 1000, 4200);
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    var idStr = String(tmdbId || "").trim();
    var epTail = idStr.match(/^(.*?):(\d+):(\d+)$/);
    if (epTail) {
      tmdbId = epTail[1];
      if (season == null) season = parseInt(epTail[2], 10);
      if (episode == null) episode = parseInt(epTail[3], 10);
    }

    var baseUrl = await resolveMainUrl();
    var targetInfo = await resolveTargetInfo(tmdbId, mediaType);
    var pageUrl = null;

    if (targetInfo.customSlug) {
      pageUrl = targetInfo.customSlug.indexOf("http") === 0
        ? targetInfo.customSlug
        : (baseUrl + "/" + targetInfo.customSlug.replace(/^\/+/, ""));
    } else if (targetInfo.titles.length > 0) {
      var searchHits = await Promise.all(targetInfo.titles.slice(0, 3).map(function (q) {
        return safeTextFetch(baseUrl + "/?s=" + encodeURIComponent(q), { timeoutMs: 4000 }).then(function (sRes) {
          if (!sRes || !sRes.text) return null;
          return pickSearchResult(sRes.text, baseUrl, mediaType, season, episode);
        }).catch(function () { return null; });
      }));
      for (var i = 0; i < searchHits.length; i++) {
        if (searchHits[i]) { pageUrl = searchHits[i]; break; }
      }
    }

    if (!pageUrl) return [];
    var watchUrl = pageUrl;
    var refUrl = baseUrl + "/";
    if (pageUrl.indexOf("/watch/") === -1) {
      var pRes = await safeTextFetch(pageUrl, { headers: { Referer: baseUrl + "/" } });
      if (!pRes || !pRes.text) return [];
      refUrl = pRes.url || pageUrl;
      if (String(mediaType || "").toLowerCase() !== "movie" && episode != null) {
        var epRe = new RegExp("href=[\"']([^\"']*\\/episode\\/[^\"']*(?:الحلقة|حلقة|ep)-?0*" + episode + "(?!\\d)[^\"']*)[\"']", "i");
        var epM = pRes.text.match(epRe);
        if (epM && epM[1]) {
          var epPage = epM[1].indexOf("http") === 0 ? epM[1] : (baseUrl + "/" + epM[1].replace(/^\/+/, ""));
          var epRes = await safeTextFetch(epPage, { headers: { Referer: refUrl } });
          if (epRes && epRes.text) {
            pRes = epRes;
            refUrl = epRes.url || epPage;
          }
        }
      }
      var wM = pRes.text.match(/href=["']([^"']*\/watch\/[^"']+)["']/i);
      if (wM && wM[1]) {
        watchUrl = wM[1].indexOf("http") === 0 ? wM[1] : (baseUrl + "/" + wM[1].replace(/^\/+/, ""));
      }
    }

    var rawItems = await resolveWatchPage(watchUrl, refUrl, baseUrl);
    var streams = [];
    var seen = {};
    for (var r = 0; r < rawItems.length; r++) {
      var item = rawItems[r];
      if (!item || !item.url || seen[item.url]) continue;
      seen[item.url] = true;
      var q = detectQuality(item.url, item.label);
      var isHls = item.url.indexOf(".m3u8") !== -1;
      var refOrigM = String(item.referer || "").match(/^(https?:\/\/[^/]+)/i);
      var hdrs = { "User-Agent": USER_AGENT, "Referer": item.referer || watchUrl };
      if (refOrigM) hdrs.Origin = refOrigM[1];
      streams.push({
        name: PROVIDER_NAME + " - " + q,
        title: PROVIDER_NAME + " \u2022 " + (item.label || "Stream") + " (" + q + ")",
        url: item.url,
        quality: q,
        language: "ar",
        provider: PROVIDER_ID,
        type: isHls ? "hls" : "mp4",
        headers: safeHeaders(hdrs),
        subtitles: []
      });
    }
    return streams;
  } catch (err) {
    console.error("[EgyBeest] getStreams error: " + (err && err.message ? err.message : err));
    return [];
  }
}

function onSettings() {
  return [
    { type: "header", label: "EgyBeest Settings" },
    { type: "text", key: "domain", label: "Base URL", placeholder: DEFAULT_MAIN_URL, defaultValue: DEFAULT_MAIN_URL }
  ];
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams, onSettings: onSettings };
}

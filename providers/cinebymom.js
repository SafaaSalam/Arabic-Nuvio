/**
 * Cineby.mom - Nuvio JS Provider
 * Repository: https://github.com/SafaaSalam/Arabic-Nuvio
 *
 * Compatible with:
 * - NuvioTV (QuickJS 1.0.5)
 * - NuvioMobile (QuickJS 1.0.15)
 */

var DEFAULT_MAIN_URL = "https://cineby.mom";
var FALLBACK_URLS = ["https://cineby.mom"];
var DEFAULT_TMDB_API_KEY = "8265bd1679663a7ea12ac168da84d2e8";
var PROVIDER_ID = "cinebymom";
var PROVIDER_NAME = "Cineby.mom";
var CUSTOM_PREFIX = "cinebymom_";
var TMDB_ID_CACHE = {};
var STREAM_CACHE = {};
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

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

function fetchWithTimeout(url, options, timeoutMs) {
  var safeUrl = encodeHeaderUrl(url);
  var opts = options || {};
  if (typeof AbortController === "undefined") return fetch(safeUrl, opts);
  var controller = new AbortController();
  var timer = setTimeout(function () {
    try { controller.abort(); } catch (e) {}
  }, timeoutMs || 4000);
  var reqOpts = Object.assign({}, opts, { signal: controller.signal });
  return fetch(safeUrl, reqOpts).then(
    function (res) { clearTimeout(timer); return res; },
    function (err) { clearTimeout(timer); throw err; }
  );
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
    }, opts.timeoutMs || 6500);
    if (!res || !res.ok || res.status === 0) return null;
    return { text: await res.text(), url: res.url || url };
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
    var res = await fetchWithTimeout(url, { method: "GET", headers: headers }, opts.timeoutMs || 6500);
    if (!res || !res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
}

async function resolveTmdbId(rawId, mediaType) {
  var isMovie = String(mediaType || "movie").toLowerCase() === "movie";
  var clean = String(rawId || "")
    .replace(/^(?:tmdb:|movie:|series:|tv:|cinebymom_)/i, "")
    .split(":")[0]
    .trim();
  if (/^\d+$/.test(clean)) return clean;

  var cacheKey = (isMovie ? "m:" : "t:") + clean;
  if (TMDB_ID_CACHE[cacheKey]) return TMDB_ID_CACHE[cacheKey];

  var tmdbKey = getTmdbKey();
  if (/^tt\d+$/i.test(clean)) {
    var found = await safeJsonFetch("https://api.themoviedb.org/3/find/" + clean + "?api_key=" + tmdbKey + "&external_source=imdb_id", { timeoutMs: 3000 });
    if (found) {
      var list = isMovie
        ? (found.movie_results && found.movie_results.length ? found.movie_results : found.tv_results)
        : (found.tv_results && found.tv_results.length ? found.tv_results : found.movie_results);
      if (list && list.length) {
        TMDB_ID_CACHE[cacheKey] = String(list[0].id);
        return TMDB_ID_CACHE[cacheKey];
      }
    }
  }

  if (clean) {
    var qTitle = clean.replace(/[-_]+/g, " ").replace(/\b(19|20)\d{2}\b/g, "").trim();
    if (qTitle) {
      var sData = await safeJsonFetch("https://api.themoviedb.org/3/search/" + (isMovie ? "movie" : "tv") + "?api_key=" + tmdbKey + "&query=" + encodeURIComponent(qTitle));
      if (sData && Array.isArray(sData.results) && sData.results.length) {
        return String(sData.results[0].id);
      }
    }
  }
  return null;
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

    var cacheKey = String(tmdbId || "") + "|" + String(mediaType || "") + "|" + String(season || "") + "|" + String(episode || "");
    var cached = STREAM_CACHE[cacheKey];
    if (cached && Date.now() < cached.exp) return cached.val;

    var resolvedId = await resolveTmdbId(tmdbId, mediaType);
    if (!resolvedId) return [];

    var isMovie = String(mediaType || "movie").toLowerCase() === "movie";
    var base = "https://vixsrc.to";
    var apiPath = isMovie ? "movie/" + resolvedId : "tv/" + resolvedId + "/" + (season || 1) + "/" + (episode || 1);
    var api = await safeJsonFetch(base + "/api/" + apiPath, { headers: safeHeaders({ Referer: base + "/" }), timeoutMs: 4000 });
    if (!api || !api.src) return [];

    var embed = await safeTextFetch(base + api.src, { headers: safeHeaders({ Referer: base + "/" }), timeoutMs: 4000 });
    if (!embed || !embed.text) return [];

    var token = embed.text.match(/'token':\s*'([^']+)'/);
    var expires = embed.text.match(/'expires':\s*'([^']+)'/);
    var pl = embed.text.match(/url:\s*'(https?:\/\/[^']+\/playlist\/[^']+)'/);
    if (!token || !expires || !pl) return [];

    var sep = pl[1].indexOf("?") !== -1 ? "&" : "?";
    var master = pl[1] + sep + "token=" + token[1] + "&expires=" + expires[1];
    var out = [{
      name: PROVIDER_NAME + " - VixSrc",
      title: PROVIDER_NAME + " \u2022 VixSrc (HLS, multi-audio + subtitles)",
      url: master,
      quality: "1080p",
      language: "en",
      provider: PROVIDER_ID,
      type: "hls",
      headers: safeHeaders({ "User-Agent": USER_AGENT, "Referer": base + "/", "Origin": base }),
      subtitles: []
    }];
    STREAM_CACHE[cacheKey] = { val: out, exp: Date.now() + 180000 };
    return out;
  } catch (err) {
    console.error("[Cineby.mom] getStreams error: " + (err && err.message ? err.message : err));
    return [];
  }
}

function onSettings() {
  return [
    { type: "header", label: "Cineby.mom Settings" },
    { type: "text", key: "domain", label: "Base URL", placeholder: DEFAULT_MAIN_URL, defaultValue: DEFAULT_MAIN_URL }
  ];
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams, onSettings: onSettings };
}

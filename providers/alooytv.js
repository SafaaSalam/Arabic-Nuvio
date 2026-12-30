/**
 * AlooyTv - Nuvio JS Provider
 * Repository: https://github.com/SafaaSalam/Arabic-Nuvio
 *
 * Compatible with:
 * - NuvioTV (QuickJS 1.0.5)
 * - NuvioMobile (QuickJS 1.0.15)
 */

var GATEWAY_URL = "https://ilooytv.ink/";
var FALLBACK_GATEWAY_URL = "https://fitnur.com/alooytv";
var FALLBACK_DOMAIN = "https://af.ilooytv.cc";
var DEFAULT_MAIN_URL = "https://as.alooytv18.xyz";
var FALLBACK_URLS = ["https://ar.alooytv18.xyz", "https://af.ilooytv.cc", "https://ah.alooytv18.xyz"];
var DOMAIN_CACHE = null;
var DOMAIN_PROBED = false;
var DEFAULT_TMDB_API_KEY = "8265bd1679663a7ea12ac168da84d2e8";
var PROVIDER_NAME = "AlooyTv";
var USER_AGENT = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
var ALOOY_SEC_CH_UA = '"Google Chrome";v="159", "Not/A)Brand";v="8", "Chromium";v="159"';

function getSettings() {
  var s = (typeof globalThis !== "undefined" && globalThis.SCRAPER_SETTINGS) ? globalThis.SCRAPER_SETTINGS : {};
  return s || {};
}

function getTmdbKey() {
  if (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY && String(globalThis.TMDB_API_KEY).trim()) {
    return String(globalThis.TMDB_API_KEY).trim();
  }
  return DEFAULT_TMDB_API_KEY;
}

function decodeIdSlug(slug) {
  var pct = String(slug).replace(/~([0-9a-fA-F]{2})/g, "%$1");
  try { return decodeURIComponent(pct); } catch (e) { return pct; }
}


function fetchWithTimeout(url, options, timeoutMs) {
  var ms = timeoutMs || 4500;
  return Promise.race([
    fetch(url, options),
    new Promise(function (_, reject) {
      setTimeout(function () { reject(new Error("Timeout")); }, ms);
    })
  ]);
}

async function safeTextFetch(url, options) {
  try {
    var opts = options || {};
    var headers = safeHeaders(Object.assign({
      "User-Agent": USER_AGENT,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    }, opts.headers || {}));
    var res = await fetchWithTimeout(encodeHeaderUrl(url), {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body
    }, (typeof opts !== "undefined" && opts && opts.timeoutMs) ? opts.timeoutMs : 4500);
    if (!res || !res.ok || res.status === 0) return null;
    var text = await res.text();
    return { text: text, url: res.url || url };
  } catch (e) {
    return null;
  }
}

async function safeJsonFetch(url) {
  try {
    var res = await fetchWithTimeout(encodeHeaderUrl(url), {
      method: "GET",
      headers: safeHeaders({ "User-Agent": USER_AGENT, "Accept": "application/json" })
    }, (typeof opts !== "undefined" && opts && opts.timeoutMs) ? opts.timeoutMs : 4500);
    if (!res || !res.ok || res.status === 0) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
}

// Nuvio's HTTP stack rejects headers containing raw non-ASCII characters
// (e.g. "Unexpected char 0x627"), so every URL used as a header value is percent-encoded.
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
    // Collect the whole non-ASCII run so surrogate pairs are encoded correctly.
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

// Never lets a raw non-ASCII or control char reach fetch() or ExoPlayer/OkHttp headers.
function safeHeaders(extraHeaders) {
  var headers = Object.assign({}, extraHeaders || {});
  for (var key in headers) {
    if (!Object.prototype.hasOwnProperty.call(headers, key)) continue;
    if (typeof headers[key] === "string") {
      headers[key] = encodeHeaderUrl(headers[key]);
    }
  }
  return headers;
}

function candidateUrls() {
  var list = [DEFAULT_MAIN_URL];
  for (var i = 0; i < FALLBACK_URLS.length; i++) {
    if (FALLBACK_URLS[i] && list.indexOf(FALLBACK_URLS[i]) === -1) list.push(FALLBACK_URLS[i]);
  }
  return list;
}

// Resolves a live domain once per session: a 2xx/3xx answer wins, a reachable challenge
// page (4xx) is only used when nothing better answered, and the result is cached.
async function resolveMainUrl() {
  var s = getSettings();
  if (s.domain && String(s.domain).trim()) return String(s.domain).trim().replace(/\/+$/, "");
  if (DOMAIN_CACHE) return DOMAIN_CACHE;
  if (DOMAIN_PROBED) return DEFAULT_MAIN_URL.replace(/\/+$/, "");
  DOMAIN_PROBED = true;
  if (typeof fetch !== "function") return DEFAULT_MAIN_URL.replace(/\/+$/, "");
  var candidates = candidateUrls();
  if (candidates.length === 1) { DOMAIN_CACHE = candidates[0].replace(/\/+$/, ""); return DOMAIN_CACHE; }
  var picked = await new Promise(function (resolve) {
    var fallback = null, settled = 0, done = false;
    var timer = setTimeout(function () { if (!done) { done = true; resolve(fallback || DEFAULT_MAIN_URL); } }, 1600);
    for (var i = 0; i < candidates.length; i++) {
      (function (c) {
        fetchWithTimeout(c, { method: "HEAD", headers: safeHeaders({ "User-Agent": USER_AGENT }) }, 1500)
          .then(function (res) {
            if (!res || res.status >= 500) return;
            if (res.status >= 200 && res.status < 400 && !done) { done = true; clearTimeout(timer); resolve(c); }
            else if (!fallback) fallback = c;
          })
          .catch(function () {})
          .finally(function () {
            settled++;
            if (settled >= candidates.length && !done) { done = true; clearTimeout(timer); resolve(fallback || DEFAULT_MAIN_URL); }
          });
      })(candidates[i]);
    }
  });
  DOMAIN_CACHE = String(picked || DEFAULT_MAIN_URL).replace(/\/+$/, "");
  return DOMAIN_CACHE;
}

var ACTIVE_DOMAIN_CACHE = null;

async function resolveActiveDomain() {
  var s = getSettings();
  if (s.domain && String(s.domain).trim()) {
    return String(s.domain).trim().replace(/\/+$/, "");
  }
  if (ACTIVE_DOMAIN_CACHE) return ACTIVE_DOMAIN_CACHE;
  var gateways = [GATEWAY_URL, FALLBACK_GATEWAY_URL];
  for (var gi = 0; gi < gateways.length; gi++) {
    var gate = await safeTextFetch(gateways[gi], { timeoutMs: 2800 });
    if (gate && gate.text) {
      var m = gate.text.match(/href=["'](https?:\/\/[^"']*(?:a|i)looy-?tv[^"']*\.(?:xyz|cc))[^"']*["']/i);
      if (m && m[1]) {
        ACTIVE_DOMAIN_CACHE = m[1].replace(/^(https?:\/\/[^/?#]+).*$/i, "$1");
        return ACTIVE_DOMAIN_CACHE;
      }
    }
  }
  ACTIVE_DOMAIN_CACHE = FALLBACK_DOMAIN;
  return ACTIVE_DOMAIN_CACHE;
}

async function resolveTargetInfo(rawId, mediaType) {
  var idStr = String(rawId || "").trim();
  if (idStr.indexOf("alooy_") === 0) {
    var slug = decodeIdSlug(idStr.slice(6).split(":")[0].replace(/__/g, "/"));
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

  var details = await safeJsonFetch("https://api.themoviedb.org/3/" + normalizedType + "/" + tmdbId + "?api_key=" + tmdbKey + "&append_to_response=translations");
  if (!details) return { titles: [] };

  var titles = [];
  if (details.translations && Array.isArray(details.translations.translations)) {
    for (var i = 0; i < details.translations.translations.length; i++) {
      var tr = details.translations.translations[i];
      if (tr && tr.iso_639_1 === "ar" && tr.data) {
        var t = tr.data.title || tr.data.name;
        if (t && String(t).trim()) titles.push(String(t).trim());
      }
    }
  }
  var en = details.title || details.name;
  var orig = details.original_title || details.original_name;
  if (en && titles.indexOf(en) === -1) titles.push(en);
  if (orig && titles.indexOf(orig) === -1) titles.push(orig);
  return { titles: titles };
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    var idParts = String(tmdbId || "").split(":");
    if (idParts.length >= 3) {
      if (season == null && /^\d+$/.test(idParts[1])) season = parseInt(idParts[1], 10);
      if (episode == null && /^\d+$/.test(idParts[2])) episode = parseInt(idParts[2], 10);
      tmdbId = idParts[0];
    }
    var boot = await Promise.all([
      resolveActiveDomain(),
      resolveTargetInfo(tmdbId, mediaType)
    ]);
    var domain = boot[0];
    var targetInfo = boot[1];
    var watchUrl = null;

    if (targetInfo.customSlug) {
      var cleanSlug = targetInfo.customSlug.replace(/^\/+|\/+$/g, "").replace(/^watch\//i, "");
      watchUrl = targetInfo.customSlug.indexOf("http") === 0
        ? targetInfo.customSlug
        : (domain + "/watch/" + cleanSlug + (cleanSlug.indexOf(".html") !== -1 ? "" : ".html"));
    } else if (targetInfo.titles && targetInfo.titles.length > 0) {
      var searchHits = await Promise.all(targetInfo.titles.slice(0, 3).map(function (q) {
        return safeTextFetch(domain + "/search?q=" + encodeURIComponent(q), {
          headers: safeHeaders({ Referer: domain + "/" }),
          timeoutMs: 3000
        }).then(function (sRes) {
          if (!sRes || !sRes.text) return null;
          var m = sRes.text.match(/<div[^>]*class=["'][^"']*movie-title[^"']*["'][^>]*>[\s\S]*?<a[^>]*href=["']([^"']+)["']/i);
          if (m && m[1]) {
            return m[1].indexOf("http") === 0 ? m[1] : (domain + "/" + m[1].replace(/^\/+/, ""));
          }
          return null;
        });
      }));
      for (var hi = 0; hi < searchHits.length; hi++) {
        if (searchHits[hi]) { watchUrl = searchHits[hi]; break; }
      }
    }

    if (!watchUrl) return [];

    var pageRes = await safeTextFetch(watchUrl, { headers: safeHeaders({ Referer: domain + "/" }) });
    if (!pageRes || !pageRes.text) return [];

    var targetHtml = pageRes.text;
    var epLinks = [];
    var seasonParts = pageRes.text.split(/(?=<div\s+class=["']season["'])/i);
    var blocks = seasonParts.length > 1 ? seasonParts : [pageRes.text];
    var epRegex = /<a[^>]*href=["']([^"']+\?key=[^"']+)["'][^>]*class=["'][^"']*btn-ep[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;

    function detectBlockSeason(blockHtml) {
      var hm = blockHtml.match(/<div[^>]*class=["'][^"']*movie-heading[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
      if (!hm) return 1;
      var txt = hm[1].replace(/<[^>]+>/g, " ").trim();
      var numM = txt.match(/(\d+)/);
      if (numM) return parseInt(numM[1], 10);
      var ordMap = [
        [/الأول|الاول/, 1], [/الثاني|الثانى/, 2], [/الثالث/, 3], [/الرابع/, 4], [/الخامس/, 5],
        [/السادس/, 6], [/السابع/, 7], [/الثامن/, 8], [/التاسع/, 9], [/العاشر/, 10]
      ];
      for (var oi = 0; oi < ordMap.length; oi++) {
        if (ordMap[oi][0].test(txt)) return ordMap[oi][1];
      }
      return 1;
    }

    for (var bi = 0; bi < blocks.length; bi++) {
      var blockHtml = blocks[bi];
      if (blocks.length > 1 && !/^<div\s+class=["']season["']/i.test(blockHtml)) continue;
      var blockSeason = blocks.length > 1 ? detectBlockSeason(blockHtml) : (season != null ? parseInt(season, 10) : 1);
      epRegex.lastIndex = 0;
      var match;
      while ((match = epRegex.exec(blockHtml)) !== null) {
        var href = match[1];
        var text = match[2].replace(/<[^>]+>/g, "").trim();
        var numM = text.match(/(\d+)/);
        epLinks.push({
          url: href.indexOf("http") === 0 ? href : (domain + "/" + href.replace(/^\/+/, "")),
          season: blockSeason,
          ep: numM ? parseInt(numM[1], 10) : (epLinks.length + 1),
          label: text
        });
      }
    }

    if (epLinks.length > 0) {
      var targetEpNum = episode != null ? parseInt(episode, 10) : 1;
      var targetSeasonNum = season != null ? parseInt(season, 10) : null;
      var chosen = null;
      if (targetSeasonNum != null) {
        for (var sj = 0; sj < epLinks.length; sj++) {
          if (epLinks[sj].season === targetSeasonNum && epLinks[sj].ep === targetEpNum) {
            chosen = epLinks[sj];
            break;
          }
        }
      }
      if (!chosen) {
        for (var j = 0; j < epLinks.length; j++) {
          if (epLinks[j].ep === targetEpNum) {
            chosen = epLinks[j];
            break;
          }
        }
      }
      if (!chosen) chosen = epLinks[0];
      var epRes = await safeTextFetch(chosen.url, { headers: safeHeaders({ Referer: watchUrl }) });
      if (epRes && epRes.text) {
        targetHtml = epRes.text;
      }
    }

    var streams = [];
    var seen = {};
    var srcRegex = /<source[^>]*src=["']([^"']+)["']/gi;
    var sm;
    while ((sm = srcRegex.exec(targetHtml)) !== null) {
      var src = sm[1].trim();
      if (!src || /^https?:\/\/vid\d*\.0\/?$/i.test(src) || !/^https?:\/\/[^/?#]+\.[^/?#]+\//i.test(src) || seen[src]) continue;
      seen[src] = true;
      var isHls = src.indexOf(".m3u8") !== -1;
      var refDomain = domain.replace(/\/+$/, "");
      streams.push({
        name: PROVIDER_NAME + " - HD",
        title: "AlooyTv \u2022 Direct " + (isHls ? "HLS" : "MP4"),
        url: src,
        quality: "720p",
        language: "ar",
        provider: "alooytv",
        type: isHls ? "hls" : "mp4",
        headers: safeHeaders({
          "User-Agent": USER_AGENT,
          "sec-ch-ua": ALOOY_SEC_CH_UA,
          "sec-ch-ua-mobile": "?1",
          "sec-ch-ua-platform": '"Android"',
          "Accept": "*/*",
          "Accept-Encoding": "identity",
          "Accept-Language": "ar-IQ,ar;q=0.9,en-US;q=0.8,en;q=0.7",
          "Referer": refDomain + "/",
          "Sec-Fetch-Site": "cross-site",
          "Sec-Fetch-Mode": "no-cors",
          "Sec-Fetch-Dest": "video",
          "Sec-Fetch-Storage-Access": "none"
        }),
        subtitles: []
      });
    }

    return streams;
  } catch (err) {
    console.error("[AlooyTv] getStreams error: " + (err && err.message ? err.message : err));
    return [];
  }
}

function onSettings() {
  return [
    {
      type: "header",
      label: "AlooyTv Settings"
    },
    {
      type: "text",
      key: "domain",
      label: "Custom Domain Override (optional)",
      placeholder: FALLBACK_DOMAIN,
      defaultValue: ""
    }
  ];
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams, onSettings: onSettings };
}
if (typeof globalThis !== "undefined") {
  globalThis.getStreams = getStreams;
  globalThis.onSettings = onSettings;
}

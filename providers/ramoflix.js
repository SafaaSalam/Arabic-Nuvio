/**
 * RamoFlix - Nuvio JS Provider
 * Repository: https://github.com/SafaaSalam/Arabic-Nuvio
 *
 * Compatible with:
 * - NuvioTV (QuickJS 1.0.5)
 * - NuvioMobile (QuickJS 1.0.15)
 */

var DEFAULT_MAIN_URL = "https://ramoflix.org";
var FALLBACK_URLS = ["https://ramoflix.org"];
var DOMAIN_CACHE = null;
var DOMAIN_PROBED = false;
var DEFAULT_TMDB_API_KEY = "8265bd1679663a7ea12ac168da84d2e8";
var PROVIDER_ID = "ramoflix";
var PROVIDER_NAME = "RamoFlix";
var CUSTOM_PREFIX = "ramoflix_";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function getSettings() {
  var s = (typeof globalThis !== "undefined" && globalThis.SCRAPER_SETTINGS) ? globalThis.SCRAPER_SETTINGS : {};
  return s || {};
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

function fetchWithTimeout(url, options, timeoutMs) {
  var ms = timeoutMs || 3800;
  return new Promise(function (resolve, reject) {
    var settled = false;
    var timer = setTimeout(function () { if (!settled) { settled = true; reject(new Error("Timeout")); } }, ms);
    Promise.resolve(fetch(url, options)).then(function (res) {
      if (!settled) { settled = true; clearTimeout(timer); resolve(res); }
    }).catch(function (err) {
      if (!settled) { settled = true; clearTimeout(timer); reject(err); }
    });
  });
}

async function resolveMainUrl() {
  var s = getSettings();
  if (s.domain && String(s.domain).trim()) return String(s.domain).trim().replace(/\/+$/, "");
  if (DOMAIN_CACHE) return DOMAIN_CACHE;
  if (DOMAIN_PROBED) return DEFAULT_MAIN_URL;
  DOMAIN_PROBED = true;
  if (typeof fetch !== "function") return DEFAULT_MAIN_URL;
  if (FALLBACK_URLS.length <= 1) { DOMAIN_CACHE = (FALLBACK_URLS[0] || DEFAULT_MAIN_URL).replace(/\/+$/, ""); return DOMAIN_CACHE; }
  var picked = await new Promise(function (resolve) {
    var settled = 0, done = false;
    var timer = setTimeout(function () { if (!done) { done = true; resolve(DEFAULT_MAIN_URL); } }, 1600);
    for (var i = 0; i < FALLBACK_URLS.length; i++) {
      (function (c) {
        fetchWithTimeout(c, { method: "HEAD", headers: safeHeaders({ "User-Agent": USER_AGENT }) }, 1500)
          .then(function (res) {
            if (res && res.status >= 200 && res.status < 400 && !done) { done = true; clearTimeout(timer); resolve(c); }
          })
          .catch(function () {})
          .finally(function () {
            settled++;
            if (settled >= FALLBACK_URLS.length && !done) { done = true; clearTimeout(timer); resolve(DEFAULT_MAIN_URL); }
          });
      })(FALLBACK_URLS[i]);
    }
  });
  DOMAIN_CACHE = String(picked || DEFAULT_MAIN_URL).replace(/\/+$/, "");
  return DOMAIN_CACHE;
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
    }, opts.timeoutMs || 4500);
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
      "Accept": "application/json, text/plain, */*"
    }, opts.headers || {}));
    var res = await fetchWithTimeout(encodeHeaderUrl(url), {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body
    }, opts.timeoutMs || 4500);
    if (!res || !res.ok || res.status === 0) return null;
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
  if (!details) return { tmdbId: tmdbId, titles: [] };

  var titles = [];
  var en = details.title || details.name;
  var orig = details.original_title || details.original_name;
  if (en && titles.indexOf(en) === -1) titles.push(en);
  if (orig && titles.indexOf(orig) === -1) titles.push(orig);
  return { tmdbId: tmdbId, titles: titles };
}

function extractEmbedUrlsFromPage(html, mediaType, season, episode) {
  var urls = [];
  var sNum = season != null ? parseInt(season, 10) : 1;
  var epNum = episode != null ? parseInt(episode, 10) : 1;

  // 1. Movie `var Servers = {...}`
  var srvM = html.match(/var\s+Servers\s*=\s*(\{[\s\S]*?\})\s*;/i);
  if (srvM && srvM[1]) {
    try {
      var obj = JSON.parse(srvM[1]);
      var keys = ["embedru", "vidlink", "superembed", "vidsrc", "vidsrc2", "movieclub"];
      for (var i = 0; i < keys.length; i++) {
        if (obj[keys[i]] && String(obj[keys[i]]).indexOf("http") === 0) {
          urls.push({ url: String(obj[keys[i]]), label: keys[i] });
        }
      }
    } catch (e) {}
  }

  // 2. TV `data-load-embed="<tmdbId>"`
  if (urls.length === 0) {
    var tmdbM = html.match(/data-load-embed=["'](\d+)["']/i);
    if (tmdbM && tmdbM[1]) {
      var tid = tmdbM[1];
      if (String(mediaType || "").toLowerCase() === "movie") {
        urls.push({ url: "https://vidfast.pro/movie/" + tid, label: "Vidfast" });
        urls.push({ url: "https://cinesrc.st/embed/movie/" + tid, label: "Cinesrc" });
        urls.push({ url: "https://www.vidy.st/movie/" + tid, label: "Videasy" });
      } else {
        urls.push({ url: "https://vidfast.pro/tv/" + tid + "/" + sNum + "/" + epNum, label: "Vidfast" });
        urls.push({ url: "https://cinesrc.st/embed/tv/" + tid + "/" + sNum + "/" + epNum, label: "Cinesrc" });
        urls.push({ url: "https://www.vidy.st/tv/" + tid + "/" + sNum + "/" + epNum, label: "Videasy" });
        urls.push({ url: "https://embed.vidrift.net/embed/tv/" + tid + "/" + sNum + "/" + epNum + "?autoPlay=true", label: "Vidrift" });
      }
    }
  }

  return urls;
}

async function extractMediaFromEmbed(embUrl, referer, label) {
  var out = [];
  var res = await safeTextFetch(embUrl, { headers: safeHeaders({ Referer: referer }), timeoutMs: 5000 });
  if (!res || !res.text) return out;
  var html = res.text.replace(/\\\//g, "/");

  var pbMatch = html.match(/https?:\/\/[^"'\s]+\/api\/videos\/[^"'\s]+\/playback[^"'\s]*/i);
  if (pbMatch) {
    var pbJson = await safeJsonFetch(pbMatch[0], { headers: safeHeaders({ Referer: embUrl }), timeoutMs: 5000 });
    if (pbJson && pbJson.url) out.push({ url: pbJson.url, referer: embUrl, label: label });
  }

  if (html.indexOf("function(p,a,c,k,e,d)") !== -1) {
    var unp = unpackDeanEdwards(html);
    if (unp) {
      var um = unp.match(/https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)[^\s"'<>\\]*/gi) || [];
      for (var k = 0; k < um.length; k++) out.push({ url: um[k], referer: embUrl, label: label });
    }
  }

  var dm = html.match(/https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)[^\s"'<>\\]*/gi) || [];
  for (var j = 0; j < dm.length; j++) out.push({ url: dm[j], referer: embUrl, label: label });

  return out;
}

async function resolveVixSrcStreams(tmdbId, mediaType, season, episode) {
  if (!tmdbId || !/^\d+$/.test(String(tmdbId))) return [];
  var isMovie = String(mediaType || "movie").toLowerCase() === "movie";
  var base = "https://vixsrc.to";
  var apiPath = isMovie ? "movie/" + tmdbId : "tv/" + tmdbId + "/" + (season || 1) + "/" + (episode || 1);
  var api = await safeJsonFetch(base + "/api/" + apiPath, { headers: safeHeaders({ Referer: base + "/" }), timeoutMs: 6000 });
  if (!api || !api.src) return [];
  var embed = await safeTextFetch(base + api.src, { headers: safeHeaders({ Referer: base + "/" }), timeoutMs: 6000 });
  if (!embed || !embed.text) return [];
  var token = embed.text.match(/'token':\s*'([^']+)'/);
  var expires = embed.text.match(/'expires':\s*'([^']+)'/);
  var pl = embed.text.match(/url:\s*'(https?:\/\/[^']+\/playlist\/[^']+)'/);
  if (!token || !expires || !pl) return [];
  var sep = pl[1].indexOf("?") !== -1 ? "&" : "?";
  var master = pl[1] + sep + "token=" + token[1] + "&expires=" + expires[1];
  return [{
    url: master,
    referer: base + "/",
    origin: base,
    label: "VixSrc"
  }];
}

function extractTmdbIdFromPage(html) {
  if (!html) return null;
  var srvM = html.match(/var\s+Servers\s*=\s*(\{[\s\S]*?\})\s*;/i);
  if (srvM && srvM[1]) {
    try {
      var obj = JSON.parse(srvM[1]);
      if (obj && obj.id && /^\d+$/.test(String(obj.id))) return String(obj.id);
    } catch (e) {}
  }
  var tmdbM = html.match(/data-load-embed=["'](\d+)["']/i);
  return (tmdbM && tmdbM[1]) ? tmdbM[1] : null;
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
    var vixPromise = targetInfo.tmdbId
      ? resolveVixSrcStreams(targetInfo.tmdbId, mediaType, season, episode)
      : Promise.resolve([]);

    var pageUrl = null;
    if (targetInfo.customSlug) {
      pageUrl = targetInfo.customSlug.indexOf("http") === 0
        ? targetInfo.customSlug
        : (baseUrl + "/" + targetInfo.customSlug.replace(/^\/+/, "") + "/");
    } else if (targetInfo.titles.length > 0) {
      for (var i = 0; i < targetInfo.titles.length; i++) {
        var sRes = await safeTextFetch(baseUrl + "/?s=" + encodeURIComponent(targetInfo.titles[i]));
        if (!sRes || !sRes.text) continue;
        var itemM = sRes.text.match(/<div[^>]*class=["'][^"']*\bposter\b[^"']*["'][^>]*>\s*<a[^>]*href=["']([^"']+)["']/i);
        if (itemM && itemM[1]) { pageUrl = itemM[1]; break; }
      }
    }

    var results = [];
    var pageReferer = baseUrl + "/";
    if (pageUrl) {
      var pageRes = await safeTextFetch(pageUrl, { headers: safeHeaders({ Referer: baseUrl + "/" }) });
      if (pageRes && pageRes.text) {
        pageReferer = pageRes.url || pageUrl;
        var pageTmdbId = extractTmdbIdFromPage(pageRes.text);
        if (!targetInfo.tmdbId && pageTmdbId) {
          vixPromise = resolveVixSrcStreams(pageTmdbId, mediaType, season, episode);
        }
        var embeds = extractEmbedUrlsFromPage(pageRes.text, mediaType, season, episode);
        if (embeds.length > 0) {
          results = await Promise.all(embeds.map(function (e) {
            return extractMediaFromEmbed(e.url, pageReferer, e.label);
          }));
        }
      }
    }

    var vixItems = await vixPromise;
    if (vixItems && vixItems.length) results.unshift(vixItems);

    var streams = [];
    var seen = {};
    for (var r = 0; r < results.length; r++) {
      for (var m = 0; m < results[r].length; m++) {
        var item = results[r][m];
        if (!item || !item.url || seen[item.url]) continue;
        seen[item.url] = true;
        var isHls = item.url.indexOf(".m3u8") !== -1 || item.label === "VixSrc";
        var hdrs = { "User-Agent": USER_AGENT, "Referer": item.referer || pageReferer };
        if (item.origin) hdrs.Origin = item.origin;
        streams.push({
          name: PROVIDER_NAME + " - " + (item.label || "HD"),
          title: PROVIDER_NAME + " \u2022 " + (item.label || "Stream") + " (" + (isHls ? "HLS" : "MP4") + ")",
          url: item.url,
          quality: "1080p",
          language: "en",
          provider: PROVIDER_ID,
          type: isHls ? "hls" : "mp4",
          headers: safeHeaders(hdrs),
          subtitles: []
        });
      }
    }
    return streams;
  } catch (err) {
    console.error("[RamoFlix] getStreams error: " + (err && err.message ? err.message : err));
    return [];
  }
}

function onSettings() {
  return [
    { type: "header", label: "RamoFlix Settings" },
    { type: "text", key: "domain", label: "Base URL", placeholder: DEFAULT_MAIN_URL, defaultValue: DEFAULT_MAIN_URL }
  ];
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams, onSettings: onSettings };
}
if (typeof globalThis !== "undefined") {
  globalThis.getStreams = getStreams;
  globalThis.onSettings = onSettings;
}

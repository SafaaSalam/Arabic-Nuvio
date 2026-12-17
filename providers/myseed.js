/**
 * CVN-MySeed - Nuvio JS Provider
 * Repository: https://github.com/SafaaSalam/Arabic-Nuvio
 *
 * Compatible with:
 * - NuvioTV (QuickJS 1.0.5)
 * - NuvioMobile (QuickJS 1.0.15)
 */

var DEFAULT_MAIN_URL = "https://m.myseed.tv";
var FALLBACK_URLS = [];
var DOMAIN_CACHE = null;
var DOMAIN_PROBED = false;
var DEFAULT_TMDB_API_KEY = "8265bd1679663a7ea12ac168da84d2e8";
var PROVIDER_ID = "myseed";
var PROVIDER_NAME = "CVN-MySeed";
var CUSTOM_PREFIX = "myseed_";
var SEARCH_PATH = "/?s={query}";
var SEARCH_PATHS = ["/?s={query}","/search.php?keywords={query}","/search?q={query}","/search/?q={query}","/search/{query}"];
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function getSettings() {
  var s = (typeof globalThis !== "undefined" && globalThis.SCRAPER_SETTINGS) ? globalThis.SCRAPER_SETTINGS : {};
  return s || {};
}

function candidateUrls() {
  var list = [DEFAULT_MAIN_URL];
  for (var i = 0; i < FALLBACK_URLS.length; i++) {
    if (FALLBACK_URLS[i] && list.indexOf(FALLBACK_URLS[i]) === -1) list.push(FALLBACK_URLS[i]);
  }
  return list;
}

// Nuvio's HTTP stack rejects headers containing raw non-ASCII characters
// (e.g. "Unexpected char 0x627"), so every URL sent as a header value must be percent-encoded.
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

function getMainUrl() {
  var s = getSettings();
  var domain = (s.domain && String(s.domain).trim()) ? String(s.domain).trim() : DEFAULT_MAIN_URL;
  return domain.replace(/\/+$/, "");
}

// QuickJS-compatible fetch timeout wrapper with timer cleanup.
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

// Resolves the working domain once per session: first 2xx/3xx wins immediately (1.5s cap).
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

function getTmdbKey() {
  if (typeof globalThis !== "undefined" && globalThis.TMDB_API_KEY && String(globalThis.TMDB_API_KEY).trim()) {
    return String(globalThis.TMDB_API_KEY).trim();
  }
  return DEFAULT_TMDB_API_KEY;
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
    var text = await res.text();
    return { text: text, url: res.url || url };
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

var ADDON_META_RAW = "https://raw.githubusercontent.com/SafaaSalam/Arabic-Nuvio/data/addon/meta";
var EP_WORD_RE = "(?:الحلقة|الحلقه|حلقة|حلقه|episodes?|eps|ep)";

function safeDecodeUri(s) {
  try { return decodeURIComponent(s); } catch (e) { return s; }
}

// "~d9~85" (ids avoid "%") -> real characters
function decodeIdSlug(slug) {
  return safeDecodeUri(String(slug).replace(/~([0-9a-fA-F]{2})/g, "%$1"));
}

function stripTagsText(s) {
  return String(s || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

// Exact episode / series URL that the catalog sync scraped and stored in the addon meta file.
async function lookupEpisodeMeta(rawId, season, episode) {
  try {
    var baseId = String(rawId || "").split(":")[0];
    if (!baseId) return null;
    var j = await safeJsonFetch(ADDON_META_RAW + "/series/" + encodeURIComponent(baseId) + ".json");
    var meta = j && j.meta ? j.meta : null;
    if (!meta) return null;
    var out = { website: meta.website || null, episodeUrl: null };
    var vids = meta.videos || [];
    for (var i = 0; i < vids.length; i++) {
      if (parseInt(vids[i].episode, 10) === parseInt(episode, 10) && (parseInt(vids[i].season, 10) || 1) === (parseInt(season, 10) || 1) && vids[i].episodeUrl) {
        out.episodeUrl = vids[i].episodeUrl;
        break;
      }
    }
    return out;
  } catch (e) {
    return null;
  }
}

// Finds the link of episode N (and season S) in a series page. Digits must end the number
// ("episode 3" must never match "episode 35").
function findEpisodeUrl(html, baseUrl, season, episode) {
  var wantEp = parseInt(episode, 10);
  var wantSeason = parseInt(season, 10) || 1;
  if (isNaN(wantEp)) return null;
  var epRe = new RegExp(EP_WORD_RE + "[\\s\\-_.:/]*0*(\\d{1,4})(?!\\d)", "i");
  var seasonRe = /(?:الموسم|موسم|الجزء|جزء|season)[\s\-_.:\/]*0*(\d{1,2})(?!\d)/i;
  var seasonOrdRe = /(?:الموسم|موسم|الجزء|جزء)[\s\-_.:\/]+(الأول|الاول|اول|الثاني|الثانى|ثاني|ثانى|الثالث|ثالث|الرابع|رابع|الخامس|خامس|السادس|سادس|السابع|سابع|الثامن|ثامن|التاسع|تاسع|العاشر|عاشر)/i;
  var ordMap = [
    [/الأول|الاول|اول/, 1], [/الثاني|الثانى|ثاني|ثانى/, 2], [/الثالث|ثالث/, 3],
    [/الرابع|رابع/, 4], [/الخامس|خامس/, 5], [/السادس|سادس/, 6],
    [/السابع|سابع/, 7], [/الثامن|ثامن/, 8], [/التاسع|تاسع/, 9], [/العاشر|عاشر/, 10]
  ];
  var parseSn = function (str) {
    var sm = str.match(seasonRe);
    if (sm) return parseInt(sm[1], 10);
    var om = str.match(seasonOrdRe);
    if (om) {
      for (var oi = 0; oi < ordMap.length; oi++) if (ordMap[oi][0].test(om[1])) return ordMap[oi][1];
    }
    return null;
  };
  var sxeRe = /(?:^|[^a-z])s0*(\d{1,2})[\s._-]*(?:eps?|e)0*(\d{1,4})(?!\d)/i;
  var host = "";
  var _hm1 = String(baseUrl || "").match(/^https?:\/\/([^\/?#:]+)/i); host = _hm1 ? _hm1[1].toLowerCase().replace(/^www\./, "") : "";
  var best = null;
  var re = /<a\b[^>]*?href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  var m;
  while ((m = re.exec(html)) !== null) {
    var url = fixUrl(m[1], baseUrl);
    if (host && url.indexOf(host) === -1) continue;
    var path = safeDecodeUri(url).replace(/^https?:\/\/[^\/]+/i, "");
    var text = stripTagsText(m[2]);
    var ep = null;
    var sn = null;
    var sx = path.match(sxeRe) || text.match(sxeRe);
    if (sx) { sn = parseInt(sx[1], 10); ep = parseInt(sx[2], 10); }
    if (ep === null) {
      var em = text.match(epRe) || path.match(epRe);
      if (em) ep = parseInt(em[1], 10);
    }
    if (ep !== wantEp) continue;
    if (sn === null) {
      sn = parseSn(path) || parseSn(text) || 1;
    }
    if (sn === wantSeason) return url;
    if (!best) best = url;
  }
  return best;
}

// True when the page URL itself is the page of episode N (e.g. ".../series-ep-5/").
function urlIsEpisode(url, episode) {
  var wantEp = parseInt(episode, 10);
  if (isNaN(wantEp)) return false;
  var path = safeDecodeUri(String(url || "")).replace(/^https?:\/\/[^\/]+/i, "");
  var re = new RegExp(EP_WORD_RE + "[\\s\\-_.:/]*0*(\\d{1,4})(?!\\d)", "i");
  var m = path.match(re);
  if (m) return parseInt(m[1], 10) === wantEp;
  var sx = path.match(/(?:^|[^a-z])s0*\d{1,2}[\s._-]*e0*(\d{1,4})(?!\d)/i);
  return !!sx && parseInt(sx[1], 10) === wantEp;
}

// Registrable domain of a host: "w.fasel-hd.net" and "fasel-hd.net" are the same site,
// which matters because many Arabic sites bounce between rotating subdomains.
function siteKey(hostname) {
  var h = String(hostname || "").toLowerCase().replace(/^www\./, "");
  if (!h) return "";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return h;
  var parts = h.split(".");
  var take = 2;
  var last = parts[parts.length - 1];
  var secondLast = parts.length > 1 ? parts[parts.length - 2] : "";
  if (last.length <= 3 && ["co", "com", "net", "org", "gov", "edu", "ac"].indexOf(secondLast) !== -1) take = 3;
  return parts.slice(-take).join(".");
}

function sameSite(pageHost, href) {
  if (!pageHost) return true;
  var hrefHost = "";
  var _hm4 = String(href || "").match(/^https?:\/\/([^\/?#:]+)/i); if (!_hm4) return false; hrefHost = _hm4[1];
  return siteKey(pageHost) === siteKey(hrefHost);
}

// Picks the search result whose title/URL best matches one of the wanted titles.
// An exact title match beats a whole-word match, which beats a plain substring match.
// With no match at all it returns null (a wrong show is worse than no result), except when the
// search returned exactly one candidate.
function pickBestSearchResult(html, pageUrl, titles) {
  var host = "";
  var _hm3 = String(pageUrl || "").match(/^https?:\/\/([^\/?#:]+)/i); host = _hm3 ? _hm3[1] : "";
  var norm = function (s) { return safeDecodeUri(String(s || "")).toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, " ").trim(); };
  var wanted = [];
  for (var t = 0; t < titles.length; t++) { var n = norm(titles[t]); if (n.length > 1) wanted.push(n); }
  var re = /<a\b[^>]*?href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  var m;
  var bestUrl = null;
  var bestScore = 0;
  var cands = [];
  while ((m = re.exec(html)) !== null) {
    var href = m[1];
    if (!sameSite(host, href)) continue;
    if (/\/(?:category|tag|genre|page|search|login|register|contact|wp-content|wp-admin|feed|author)\b/i.test(href)) continue;
    if (href.replace(/\/+$/, "") === String(pageUrl).replace(/\/+$/, "")) continue;
    if (cands.indexOf(href) === -1) cands.push(href);
    var label = norm(stripTagsText(m[2]));
    var hay = norm(stripTagsText(m[2]) + " " + href);
    for (var w = 0; w < wanted.length; w++) {
      var score = 0;
      if (label === wanted[w]) score = 3000 + wanted[w].length;
      else if ((" " + hay + " ").indexOf(" " + wanted[w] + " ") !== -1) score = 2000 + wanted[w].length;
      else if (hay.indexOf(wanted[w]) !== -1) score = 1000 + wanted[w].length;
      if (score > bestScore) { bestScore = score; bestUrl = href; }
    }
  }
  if (bestUrl) return bestUrl;
  return cands.length === 1 ? cands[0] : null;
}


function fixUrl(url, baseUrl) {
  if (!url) return "";
  var u = String(url).trim();
  if (u.indexOf("http://") === 0 || u.indexOf("https://") === 0) return u;
  if (u.indexOf("//") === 0) return "https:" + u;
  if (u.indexOf("/") === 0) return baseUrl + u;
  return baseUrl + "/" + u;
}

// Fallback domains that are not the one currently in use.
function otherDomainUrls(currentBaseUrl) {
  var out = [];
  var current = String(currentBaseUrl || "").replace(/\/+$/, "");
  for (var i = 0; i < FALLBACK_URLS.length; i++) {
    var d = String(FALLBACK_URLS[i] || "").replace(/\/+$/, "");
    if (d && d !== current) out.push(d);
  }
  return out;
}

// Captured links are reused on whichever domain is currently answering, so an old
// subdomain stored at sync time does not break playback after the site moves.
function moveSlugToDomain(slug, baseUrl) {
  var s = String(slug || "");
  if (!s) return "";
  if (s.indexOf("http://") !== 0 && s.indexOf("https://") !== 0) return fixUrl(s, baseUrl);
  var base = String(baseUrl || "").replace(/\/+$/, "");
  var baseHost = base.replace(/^https?:\/\//, "").toLowerCase();
  var rest = s.replace(/^https?:\/\//, "");
  var slash = rest.indexOf("/");
  var host = (slash === -1 ? rest : rest.slice(0, slash)).toLowerCase();
  if (siteKey(host) === siteKey(baseHost)) return s;
  return base + (slash === -1 ? "" : rest.slice(slash));
}

// MySeed live search uses POST /find__posts/ with csrf_token from /movies/ or /series/
async function searchTargetUrl(baseUrl, targetInfo, mediaType) {
  var searchTitles = (targetInfo && targetInfo.titles ? targetInfo.titles : []).slice(0, 3);
  if (searchTitles.length === 0) return null;
  var isMovie = String(mediaType || "movie").toLowerCase() === "movie";
  var searchType = isMovie ? "movies" : "series";

  // 1. Fetch csrf_token from /movies/ (or /series/)
  var seedPage = await safeTextFetch(baseUrl + (isMovie ? "/movies/" : "/series/"), { headers: { Referer: baseUrl + "/" }, timeoutMs: 7000 });
  var csrfM = seedPage && seedPage.text ? seedPage.text.match(/csrf__token["']\s*:\s*["']([^"']+)["']/i) : null;
  if (csrfM && csrfM[1]) {
    var csrf = csrfM[1];
    for (var ti = 0; ti < searchTitles.length; ti++) {
      var qClean = String(searchTitles[ti] || "").replace(/[:\-–—]/g, " ").replace(/\s+/g, " ").trim();
      if (!qClean) continue;
      var sr = await safeJsonFetch(baseUrl + "/find__posts/", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "X-Requested-With": "XMLHttpRequest",
          "Referer": baseUrl + (isMovie ? "/movies/" : "/series/")
        },
        body: "search=" + encodeURIComponent(qClean) + "&search_type=" + encodeURIComponent(searchType) + "&csrf_token=" + encodeURIComponent(csrf),
        timeoutMs: 7000
      });
      if (sr && sr.type === "success" && sr.html) {
        var picked = pickBestSearchResult(sr.html, baseUrl + "/", targetInfo.titles);
        if (picked) return picked;
        var firstA = sr.html.match(/<a[^>]*href=["'](https?:\/\/[^"']+)["']/i);
        if (firstA && firstA[1]) return firstA[1].replace(/\\\//g, "/");
      }
    }
  }

  // 2. Fallback to standard GET search paths
  for (var pi = 0; pi < SEARCH_PATHS.length; pi++) {
    var path = SEARCH_PATHS[pi];
    var found = await Promise.all(searchTitles.map(function (q) {
      var qClean2 = String(q || "").replace(/[:\-–—]/g, " ").replace(/\s+/g, " ").trim();
      var sUrl = baseUrl + path.replace("{query}", encodeURIComponent(qClean2));
      return safeTextFetch(sUrl, { headers: { Referer: baseUrl + "/" } }).then(function (sRes) {
        if (!sRes || !sRes.text) return null;
        return pickBestSearchResult(sRes.text, sRes.url || baseUrl, targetInfo.titles);
      }).catch(function () { return null; });
    }));
    for (var fi = 0; fi < found.length; fi++) { if (found[fi]) return found[fi]; }
  }
  return null;
}

function unpackDeanEdwards(evalText) {
  try {
    var m = evalText.match(/}\s*\(\s*(['"])([\s\S]*?)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])([\s\S]*?)\5\.split\(['"]\|['"]\)/);
    if (!m) return null;
    var p = m[2];
    var a = parseInt(m[3], 10);
    var c = parseInt(m[4], 10);
    var k = m[6].split("|");
    var chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
    function toBase(num, radix) {
      if (num === 0) return "0";
      var n = num;
      var out = "";
      while (n > 0) {
        out = chars[n % radix] + out;
        n = Math.floor(n / radix);
      }
      return out;
    }
    var dict = {};
    for (var i = 0; i < c; i++) {
      var key = toBase(i, a);
      dict[key] = (i < k.length && k[i]) ? k[i] : key;
    }
    return p.replace(/\b\w+\b/g, function (w) {
      return dict[w] !== undefined ? dict[w] : w;
    });
  } catch (e) {
    return null;
  }
}

async function resolveTargetInfo(rawId, mediaType) {
  var idStr = String(rawId || "").trim();
  if (idStr.indexOf(CUSTOM_PREFIX) === 0) {
    var slug = decodeIdSlug(idStr.slice(CUSTOM_PREFIX.length).split(":")[0].replace(/__/g, "/"));
    return { customSlug: slug, titles: [] };
  }
  if (idStr.indexOf(PROVIDER_ID + "_") === 0) {
    var slug2 = decodeIdSlug(idStr.slice((PROVIDER_ID + "_").length).split(":")[0].replace(/__/g, "/"));
    return { customSlug: slug2, titles: [] };
  }

  var normalizedType = (String(mediaType || "movie").toLowerCase() === "movie") ? "movie" : "tv";

  var malMatch = idStr.match(/^mal:(\d+)(?::(\d+))?$/i);
  if (malMatch) {
    var malId = malMatch[1];
    var aniRes = await safeJsonFetch("https://graphql.anilist.co", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "query($idMal: Int){Media(idMal: $idMal, type: ANIME){title{romaji english}}}",
        variables: { idMal: parseInt(malId, 10) }
      })
    });
    var media = aniRes && aniRes.data && aniRes.data.Media ? aniRes.data.Media : null;
    var malTitles = [];
    if (media && media.title) {
      if (media.title.english) malTitles.push(media.title.english);
      if (media.title.romaji && malTitles.indexOf(media.title.romaji) === -1) malTitles.push(media.title.romaji);
    }
    return { titles: malTitles };
  }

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

  if (!tmdbId) {
    if (/^tt\d+$/i.test(cleanId)) {
      var cmType = normalizedType === "movie" ? "movie" : "series";
      var cmData = await safeJsonFetch("https://v3-cinemeta.strem.io/meta/" + cmType + "/" + cleanId.toLowerCase() + ".json");
      if (cmData && cmData.meta && cmData.meta.name) {
        return { titles: [cmData.meta.name] };
      }
    }
    return { titles: [] };
  }

  var details = await safeJsonFetch("https://api.themoviedb.org/3/" + normalizedType + "/" + tmdbId + "?api_key=" + tmdbKey + "&append_to_response=translations");
  if (!details) return { titles: [] };

  var titles = [];
  var en = details.title || details.name;
  var orig = details.original_title || details.original_name;
  if (en && titles.indexOf(en) === -1) titles.push(en);
  if (orig && titles.indexOf(orig) === -1) titles.push(orig);

  if (details.translations && Array.isArray(details.translations.translations)) {
    for (var i = 0; i < details.translations.translations.length; i++) {
      var tr = details.translations.translations[i];
      if (tr && tr.iso_639_1 === "ar" && tr.data) {
        var t = tr.data.title || tr.data.name;
        if (t && String(t).trim() && titles.indexOf(String(t).trim()) === -1) {
          titles.push(String(t).trim());
        }
      }
    }
  }
  return { titles: titles };
}

function isJunkMediaUrl(u) {
  var s = String(u || "").toLowerCase();
  if (!s || s.indexOf("http") !== 0) return true;
  if (s.indexOf("media-imdb.com") !== -1 || s.indexOf("imdb.com") !== -1) return true;
  if (s.indexOf("youtube.com") !== -1 || s.indexOf("youtu.be") !== -1) return true;
  if (s.indexOf("doubleclick") !== -1 || s.indexOf("googlesyndication") !== -1) return true;
  if (/\/(?:trailer|teaser|promo|sample|ads?)\b/i.test(s)) return true;
  if (/\.(?:jpg|jpeg|png|webp|svg|gif|vtt|srt|css|js)(?:\?|$)/i.test(s)) return true;
  return false;
}

function detectQuality(url, ctx) {
  var s = String(ctx || "") + " " + String(url || "");
  if (/2160p|\b4k\b|uhd/i.test(s)) return "2160p";
  if (/1080p|fhd/i.test(s)) return "1080p";
  if (/720p|\bhd\b/i.test(s)) return "720p";
  if (/480p|\bsd\b/i.test(s)) return "480p";
  if (/360p/i.test(s)) return "360p";
  if (/240p/i.test(s)) return "240p";
  return "720p";
}

function qualityRank(q) {
  var s = String(q || "").toLowerCase();
  if (s.indexOf("2160") !== -1 || s.indexOf("4k") !== -1) return 2160;
  if (s.indexOf("1080") !== -1) return 1080;
  if (s.indexOf("720") !== -1) return 720;
  if (s.indexOf("hd") !== -1) return 700;
  if (s.indexOf("480") !== -1) return 480;
  if (s.indexOf("360") !== -1) return 360;
  if (s.indexOf("240") !== -1) return 240;
  return 0;
}

async function extractMediaFromHtml(htmlRaw, pageUrl, baseUrl) {
  var results = [];
  if (!htmlRaw) return results;
  var html = htmlRaw.replace(/\\\//g, "/");

  // 1. Direct <source> / <video> tags
  var srcRegex = /<(?:source|video)[^>]*src=["']([^"']+)["'][^>]*>/gi;
  var sm;
  while ((sm = srcRegex.exec(html)) !== null) {
    var src = fixUrl(sm[1], baseUrl);
    if (src && !isJunkMediaUrl(src) && (src.indexOf(".mp4") !== -1 || src.indexOf(".m3u8") !== -1)) {
      var qM = sm[0].match(/size=["']?(\d+)["']?/i);
      results.push({
        url: src,
        quality: qM ? (qM[1] + "p") : detectQuality(src, sm[0]),
        referer: pageUrl,
        label: "Direct"
      });
    }
  }

  // 2. Dean Edwards packed JS
  var evalMatches = html.match(/eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*d\s*\)[\s\S]{1,15000}/gi) || [];
  for (var eIdx = 0; eIdx < evalMatches.length; eIdx++) {
    var unpacked = unpackDeanEdwards(evalMatches[eIdx]);
    if (unpacked) {
      var packedMedia = unpacked.match(/https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)[^\s"'<>\\]*/gi) || [];
      for (var pIdx = 0; pIdx < packedMedia.length; pIdx++) {
        if (isJunkMediaUrl(packedMedia[pIdx])) continue;
        results.push({
          url: packedMedia[pIdx],
          quality: detectQuality(packedMedia[pIdx], unpacked),
          referer: pageUrl,
          label: "Packed Server"
        });
      }
    }
  }

  // 3. Direct m3u8 / mp4 links in scripts
  var directMatches = html.match(/https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)[^\s"'<>\\]*/gi) || [];
  for (var dIdx = 0; dIdx < directMatches.length; dIdx++) {
    var u = directMatches[dIdx];
    if (!isJunkMediaUrl(u)) {
      results.push({
        url: u,
        quality: detectQuality(u, ""),
        referer: pageUrl,
        label: "Stream"
      });
    }
  }

  // 4. Iframes / data-embed / data-watch / data-server (up to 6 embeds in parallel)
  var embedUrls = [];
  var embedRegex = /(?:<iframe[^>]*src|data-embed|data-watch|data-server|data-src)=["']([^"']+)["']/gi;
  var em;
  while ((em = embedRegex.exec(html)) !== null) {
    var eUrl = fixUrl(em[1], baseUrl);
    if (
      eUrl &&
      eUrl.indexOf("http") === 0 &&
      eUrl.indexOf("facebook.com") === -1 &&
      eUrl.indexOf("google.com") === -1 &&
      eUrl.indexOf("youtube.com") === -1 &&
      eUrl.indexOf("youtu.be") === -1 &&
      eUrl.indexOf("imdb.com") === -1 &&
      !/\.(?:jpg|jpeg|png|webp|svg|gif)(?:\?|$)/i.test(eUrl) &&
      embedUrls.indexOf(eUrl) === -1
    ) {
      embedUrls.push(eUrl);
    }
  }

  var embedTargets = embedUrls.slice(0, 6);
  var embedResults = await Promise.all(embedTargets.map(async function (emb, idx) {
    return await extractSingleEmbed(emb, pageUrl, null, "Embed " + (idx + 1));
  }));

  for (var er = 0; er < embedResults.length; er++) {
    for (var ei = 0; ei < embedResults[er].length; ei++) {
      results.push(embedResults[er][ei]);
    }
  }

  return results;
}

async function resolveMySeedSingleEmbed(embUrl, refererUrl, baseUrl, qualityLabel, serverName) {
  var absEmb = fixUrl(embUrl, baseUrl);
  if (!absEmb) return [];
  if (absEmb.indexOf("/vids.php") !== -1) {
    var vRes = await safeTextFetch(absEmb, { headers: { Referer: refererUrl }, timeoutMs: 6000 });
    if (!vRes || !vRes.text) return [];
    var gwM = vRes.text.match(/https?:\/\/[^"'\s]+\/player-gateway\.php[^"'\s]*/i);
    if (!gwM) return [];
    var gwUrl = gwM[0].replace(/&amp;/g, "&");
    var gwRes = await safeTextFetch(gwUrl, { headers: { Referer: absEmb }, timeoutMs: 6000 });
    if (!gwRes || !gwRes.text) return [];
    var gwMedia = gwRes.text.replace(/\\\//g, "/").match(/https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)[^\s"'<>\\]*/gi) || [];
    var gwOut = [];
    for (var gi = 0; gi < gwMedia.length; gi++) {
      if (!isJunkMediaUrl(gwMedia[gi])) {
        gwOut.push({ url: gwMedia[gi], quality: qualityLabel, referer: gwUrl, label: serverName || "MySeed Direct" });
      }
    }
    return gwOut;
  }
  return await extractSingleEmbed(absEmb, refererUrl, qualityLabel, serverName || "Embed");
}

async function extractMySeedWatchMedia(watchHtml, watchUrl, baseUrl) {
  var results = [];
  if (!watchHtml) return results;

  var csrfM = watchHtml.match(/csrf__token["']\s*:\s*["']([^"']+)["']/i);
  var postM = watchHtml.match(/data-post=["'](\d+)["']/i) || watchHtml.match(/psot_id\s*:\s*(\d+)/i);
  if (!csrfM || !postM) return results;

  var csrf = csrfM[1];
  var postId = postM[1];

  var qualities = [];
  var qRe = /data-quality=["'](\d{3,4})["']/gi;
  var qm;
  while ((qm = qRe.exec(watchHtml)) !== null) {
    if (qualities.indexOf(qm[1]) === -1) qualities.push(qm[1]);
  }
  if (qualities.length === 0) qualities = ["1080", "720", "480"];

  // Query all quality tabs in parallel
  var perQuality = await Promise.all(qualities.map(async function (q) {
    var qOut = [];
    var qLabel = q + "p";
    var qsRes = await safeJsonFetch(baseUrl + "/get__quality__servers/", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        "Referer": watchUrl
      },
      body: "post_id=" + encodeURIComponent(postId) + "&quality=" + encodeURIComponent(q) + "&csrf_token=" + encodeURIComponent(csrf),
      timeoutMs: 6000
    });

    var serverIndices = [];
    var serverNames = {};
    if (qsRes && qsRes.type === "success" && qsRes.html) {
      var liRe = /<li[^>]*data-server=["'](\d+)["'][^>]*>/gi;
      var lm;
      while ((lm = liRe.exec(qsRes.html)) !== null) {
        var idx = lm[1];
        if (serverIndices.indexOf(idx) === -1) {
          serverIndices.push(idx);
          var nm = lm[0].match(/data-server-name=["']([^"']+)["']/i);
          serverNames[idx] = nm ? nm[1] : ("Server " + idx);
        }
      }
    }
    if (serverIndices.length === 0) serverIndices = ["0", "1", "2", "3"];

    var srvResults = await Promise.all(serverIndices.slice(0, 5).map(async function (srvIdx) {
      var wsRes = await safeJsonFetch(baseUrl + "/get__watch__server/", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "X-Requested-With": "XMLHttpRequest",
          "Referer": watchUrl
        },
        body: "post_id=" + encodeURIComponent(postId) + "&quality=" + encodeURIComponent(q) + "&server=" + encodeURIComponent(srvIdx) + "&csrf_token=" + encodeURIComponent(csrf),
        timeoutMs: 6000
      });
      if (!wsRes || wsRes.type !== "success" || !wsRes.server) return [];
      var sUrl = String(wsRes.server).replace(/\\\//g, "/");
      return await resolveMySeedSingleEmbed(sUrl, watchUrl, baseUrl, qLabel, serverNames[srvIdx] || ("Server " + srvIdx));
    }));

    for (var sr = 0; sr < srvResults.length; sr++) {
      for (var si = 0; si < srvResults[sr].length; si++) {
        qOut.push(srvResults[sr][si]);
      }
    }
    return qOut;
  }));

  for (var pq = 0; pq < perQuality.length; pq++) {
    for (var pi = 0; pi < perQuality[pq].length; pi++) {
      results.push(perQuality[pq][pi]);
    }
  }
  return results;
}

async function extractSingleEmbed(emb, pageUrl, qualityOverride, labelPrefix) {
  var out = [];
  var eRes = await safeTextFetch(emb, { headers: { Referer: pageUrl }, timeoutMs: 5000 });
  if (!eRes || !eRes.text) return out;
  var eHtml = eRes.text.replace(/\\\//g, "/");

  var pbMatch = eHtml.match(/https?:\/\/[^"'\s]+\/api\/videos\/[^"'\s]+\/playback[^"'\s]*/i);
  if (pbMatch) {
    var pbJson = await safeJsonFetch(pbMatch[0], { headers: { Referer: emb }, timeoutMs: 5000 });
    if (pbJson && pbJson.url && !isJunkMediaUrl(pbJson.url)) {
      out.push({ url: pbJson.url, quality: qualityOverride || detectQuality(pbJson.url, ""), referer: emb, label: labelPrefix || "HLS Server" });
    }
  }

  if (eHtml.indexOf("function(p,a,c,k,e,d)") !== -1) {
    var unp = unpackDeanEdwards(eHtml);
    if (unp) {
      var um = unp.match(/https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)[^\s"'<>\\]*/gi) || [];
      for (var k = 0; k < um.length; k++) {
        if (!isJunkMediaUrl(um[k])) {
          out.push({ url: um[k], quality: qualityOverride || detectQuality(um[k], unp), referer: emb, label: labelPrefix || "Embed Server" });
        }
      }
    }
  }

  var b64Re2 = /atob\s*\(\s*["']([A-Za-z0-9+/=]{20,})["']\s*\)/gi;
  var bm2;
  while ((bm2 = b64Re2.exec(eHtml)) !== null) {
    try {
      var dec2 = (typeof atob === "function") ? atob(bm2[1]) : "";
      var b64M2 = dec2.match(/https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)[^\s"'<>\\]*/gi) || [];
      for (var bi2 = 0; bi2 < b64M2.length; bi2++) {
        if (!isJunkMediaUrl(b64M2[bi2])) {
          out.push({ url: b64M2[bi2], quality: qualityOverride || detectQuality(b64M2[bi2], dec2), referer: emb, label: labelPrefix || "Embed" });
        }
      }
    } catch (e) {}
  }

  var dm = eHtml.match(/https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)[^\s"'<>\\]*/gi) || [];
  for (var j = 0; j < dm.length; j++) {
    if (!isJunkMediaUrl(dm[j])) {
      out.push({ url: dm[j], quality: qualityOverride || detectQuality(dm[j], ""), referer: emb, label: labelPrefix || "Embed" });
    }
  }
  return out;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    var mainUrl = await resolveMainUrl();
    var idParts = String(tmdbId || "").split(":");
    if (idParts.length >= 3 && (season == null || episode == null)) {
      if (season == null && /^\d+$/.test(idParts[1])) season = parseInt(idParts[1], 10);
      if (episode == null && /^\d+$/.test(idParts[2])) episode = parseInt(idParts[2], 10);
    }

    // Special handler for TVgarden (Famelack Live Channels JSON)
    if (PROVIDER_ID === "tvgarden") {
      var channels = await safeJsonFetch("https://raw.githubusercontent.com/famelack/famelack-data/refs/heads/main/tv/raw/categories/all.json");
      if (!Array.isArray(channels)) return [];
      var qStr = String(tmdbId || "").replace(/^tvgarden_/, "").toLowerCase();
      var out = [];
      for (var cIdx = 0; cIdx < channels.length; cIdx++) {
        var ch = channels[cIdx];
        if (!ch || !ch.sources || !Array.isArray(ch.sources.streams) || !ch.sources.streams.length) continue;
        if ((ch.nanoid && ch.nanoid.toLowerCase() === qStr) || (ch.name && ch.name.toLowerCase().indexOf(qStr) !== -1)) {
          out.push({
            name: PROVIDER_NAME + " - Live",
            title: (ch.name || "Live Channel") + " \u2022 Live Stream",
            url: ch.sources.streams[0],
            quality: "1080p",
            language: "ar",
            provider: PROVIDER_ID,
            type: "hls",
            headers: { "User-Agent": USER_AGENT },
            subtitles: []
          });
          if (out.length >= 5) break;
        }
      }
      return out;
    }

    var targetInfo = await resolveTargetInfo(tmdbId, mediaType);
    var capturedSlug = targetInfo.customSlug || null;
    var episodeResolved = false;
    var pageRes = null;
    var targetUrl = null;

    // TV episode scraped at sync time: prefer the exact episode URL over re-resolving the series page.
    if (String(mediaType || "").toLowerCase() !== "movie" && episode != null && capturedSlug) {
      var epMeta = await lookupEpisodeMeta(tmdbId, season, episode);
      if (epMeta && epMeta.episodeUrl) {
        capturedSlug = epMeta.episodeUrl;
        episodeResolved = true;
      } else if (epMeta && epMeta.website) {
        capturedSlug = epMeta.website;
      }
    }

    // Try the primary domain first, then every fallback domain: sites rename their subdomain
    // constantly, and one dead domain should not make the whole provider return nothing.
    var domainTries = [mainUrl].concat(otherDomainUrls(mainUrl));
    for (var di = 0; di < domainTries.length; di++) {
      var baseUrl = domainTries[di];
      targetUrl = capturedSlug
        ? moveSlugToDomain(capturedSlug, baseUrl)
        : await searchTargetUrl(baseUrl, targetInfo, mediaType);
      if (!targetUrl) continue;
      pageRes = await safeTextFetch(targetUrl, { headers: { Referer: baseUrl + "/" } });
      if (pageRes && pageRes.text) {
        mainUrl = baseUrl;
        DOMAIN_CACHE = baseUrl;
        break;
      }
      pageRes = null;
    }

    if (!pageRes || !pageRes.text) return [];
    var html = pageRes.text;
    var finalPageUrl = pageRes.url || targetUrl;

    // TV episode: use the exact URL scraped at sync time, else find the episode link on the series page
    if (String(mediaType || "").toLowerCase() !== "movie" && episode != null && !episodeResolved) {
      var epUrl = findEpisodeUrl(html, finalPageUrl, season, episode);
      if (!epUrl && finalPageUrl.indexOf("/selary/") !== -1) {
        var cleanSelf = finalPageUrl.split("#")[0].replace(/\/+$/, "");
        var sLinks = [];
        var sRe = /href=["']([^"'#]+)["']/gi;
        var sm;
        while ((sm = sRe.exec(html)) !== null) {
          var absS = fixUrl(sm[1], mainUrl).split("#")[0];
          if (absS.indexOf(cleanSelf + "-") === 0 && absS.indexOf("/selary/") !== -1 && sLinks.indexOf(absS) === -1) {
            sLinks.push(absS);
          }
        }
        var wantS = parseInt(season, 10) || 1;
        sLinks.sort(function (a, b) {
          var da = safeDecodeUri(a);
          var db = safeDecodeUri(b);
          var ma = da.indexOf("-" + wantS) !== -1 || (wantS === 1 && da.indexOf("الاول") !== -1) ? 0 : 1;
          var mb = db.indexOf("-" + wantS) !== -1 || (wantS === 1 && db.indexOf("الاول") !== -1) ? 0 : 1;
          return ma - mb;
        });
        for (var si = 0; si < Math.min(sLinks.length, 4); si++) {
          var sRes = await safeTextFetch(sLinks[si], { headers: { Referer: finalPageUrl } });
          if (sRes && sRes.text) {
            epUrl = findEpisodeUrl(sRes.text, sRes.url || sLinks[si], season, episode);
            if (epUrl) break;
          }
        }
      }
      if (epUrl) {
        var epRes = await safeTextFetch(epUrl, { headers: { Referer: finalPageUrl } });
        if (epRes && epRes.text) {
          html = epRes.text;
          finalPageUrl = epRes.url || epUrl;
        }
      } else if (!urlIsEpisode(finalPageUrl, episode)) {
        // The requested episode was not found: never return the series page's links (wrong episode).
        return [];
      }
    }

    // MySeed watch page (/watch/) has all quality tabs (1080p, 720p, 480p) and all servers via AJAX
    var extracted = [];
    var watchHtml = null;
    var watchPageUrl = finalPageUrl;
    if (/\/watch\/?$/i.test(finalPageUrl)) {
      watchHtml = html;
    } else {
      var watchLinkM = html.match(/<a[^>]*href=["']([^"']*\/watch\/?)["'][^>]*>/i);
      if (watchLinkM && watchLinkM[1]) {
        var wUrl = fixUrl(watchLinkM[1], mainUrl);
        var wRes = await safeTextFetch(wUrl, { headers: { Referer: finalPageUrl } });
        if (wRes && wRes.text) {
          watchHtml = wRes.text;
          watchPageUrl = wRes.url || wUrl;
        }
      }
    }

    if (watchHtml) {
      extracted = await extractMySeedWatchMedia(watchHtml, watchPageUrl, mainUrl);
    }
    if (extracted.length === 0) {
      if (watchHtml) html = watchHtml + "\n" + html;
      extracted = await extractMediaFromHtml(html, finalPageUrl, mainUrl);
    }
    var streams = [];
    var seen = {};

    for (var k = 0; k < extracted.length; k++) {
      var item = extracted[k];
      if (!item || !item.url || seen[item.url]) continue;
      seen[item.url] = true;
      var isHls = item.url.indexOf(".m3u8") !== -1;
      var refUrl = item.referer || finalPageUrl;
      var refOrigin = "";
      var _om = String(refUrl || "").match(/^(https?:\/\/[^\/?#]+)/i); refOrigin = _om ? _om[1] : "";
      var streamHdrs = {
        "User-Agent": USER_AGENT,
        "Referer": refUrl
      };
      if (refOrigin) streamHdrs["Origin"] = refOrigin;
      streams.push({
        name: PROVIDER_NAME + " - " + (item.quality || "HD"),
        title: PROVIDER_NAME + " \u2022 " + (item.label || "Stream") + " (" + (isHls ? "HLS" : "MP4") + ")",
        url: item.url,
        quality: item.quality || "1080p",
        language: "ar",
        provider: PROVIDER_ID,
        type: isHls ? "hls" : "mp4",
        headers: safeHeaders(streamHdrs),
        subtitles: []
      });
    }

    streams.sort(function (a, b) {
      return qualityRank(b.quality) - qualityRank(a.quality);
    });

    return streams;
  } catch (err) {
    console.error("[" + PROVIDER_NAME + "] getStreams error: " + (err && err.message ? err.message : err));
    return [];
  }
}

function onSettings() {
  return [
    {
      type: "header",
      label: PROVIDER_NAME + " Settings"
    },
    {
      type: "text",
      key: "domain",
      label: "Base URL",
      placeholder: DEFAULT_MAIN_URL,
      defaultValue: DEFAULT_MAIN_URL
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

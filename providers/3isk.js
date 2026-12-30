/**
 * 3isk | قصة عشق - Nuvio JS Provider
 * Repository: https://github.com/SafaaSalam/Arabic-Nuvio
 *
 * Compatible with:
 * - NuvioTV (QuickJS 1.0.5)
 * - NuvioMobile (QuickJS 1.0.15)
 */

var DEFAULT_MAIN_URL = "https://3shq.net";
var FALLBACK_URLS = ["https://3shq.net", "https://3isko.com", "https://3iskk.xyz", "https://eshq.cam", "https://al3sk.online"];
var DOMAIN_CACHE = null;
var DOMAIN_PROBED = false;
var DEFAULT_TMDB_API_KEY = "8265bd1679663a7ea12ac168da84d2e8";
var PROVIDER_NAME = "3isk | \u0642\u0635\u0629 \u0639\u0634\u0642";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function getSettings() {
  var s = (typeof globalThis !== "undefined" && globalThis.SCRAPER_SETTINGS) ? globalThis.SCRAPER_SETTINGS : {};
  return s || {};
}

function getMainUrl() {
  var s = getSettings();
  var domain = (s.domain && String(s.domain).trim()) ? String(s.domain).trim() : DEFAULT_MAIN_URL;
  return domain.replace(/\/+$/, "");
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
  var list = [];
  var s = getSettings();
  if (s.domain && String(s.domain).trim()) {
    list.push(String(s.domain).trim().replace(/\/+$/, ""));
  }
  if (list.indexOf(DEFAULT_MAIN_URL) === -1) list.push(DEFAULT_MAIN_URL);
  for (var i = 0; i < FALLBACK_URLS.length; i++) {
    var u = String(FALLBACK_URLS[i] || "").replace(/\/+$/, "");
    if (u && list.indexOf(u) === -1) list.push(u);
  }
  return list;
}

// Resolves a live domain once per session: a 2xx/3xx answer wins, a reachable challenge
// page (4xx) is only used when nothing better answered, and the result is cached.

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

function decodeIdSlug(slug) {
  var pct = String(slug).replace(/~([0-9a-fA-F]{2})/g, "%$1");
  try { return decodeURIComponent(pct); } catch (e) { return pct; }
}

function urlOrigin(u) {
  var m = String(u || "").match(/^(https?:\/\/[^/]+)/i);
  return m ? m[1] : "";
}

function resolveRelativeUrl(base, rel) {
  var r = String(rel || "").trim();
  if (!r) return "";
  if (/^https?:\/\//i.test(r)) return r;
  if (r.indexOf("//") === 0) return "https:" + r;
  var origin = urlOrigin(base);
  if (r.charAt(0) === "/") return origin + r;
  var cleanBase = String(base || "").split("#")[0].split("?")[0];
  var dir = cleanBase.replace(/\/[^/]*$/, "/");
  return dir + r;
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
    }, (typeof opts !== "undefined" && opts && opts.timeoutMs) ? opts.timeoutMs : 4500);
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

function isDirectSiteSlug(slug) {
  return /^(?:https?:\/\/|watch\/|diziler\/|series\/|movies\/|فيلم-|مسلسل-)/i.test(String(slug || "").replace(/^\/+/, ""));
}

function slugToSearchQueries(slug) {
  var s = decodeIdSlug(String(slug || ""))
    .replace(/^https?:\/\/[^/]+\/?/i, "")
    .replace(/^(?:watch\/(?:episodes|tvshows|movies)\/(?:serie-|movie-)?|diziler\/|series\/|movies\/)/i, "")
    .replace(/[-_](?:season|s)[-_]?\d+.*$/i, "")
    .replace(/[-_](?:episode|ep|e)[-_]?\d+.*$/i, "")
    .replace(/[-_]\d{1,2}[a-z]{2,3}\d{1,2}$/i, "")
    .replace(/[-_](?:mudblij|mudbalij|mudblj|mudbij|mtrjm|hd)$/i, "")
    .replace(/[-_/]+/g, " ")
    .trim();
  return s ? [s] : [];
}

async function resolveTmdbTitles(rawId, mediaType) {
  var idStr = String(rawId || "").trim();
  if (idStr.indexOf("3isk_") === 0) {
    var slug = decodeIdSlug(idStr.slice(5).replace(/__/g, "/")).replace(/^\/+/, "");
    if (isDirectSiteSlug(slug)) {
      return { customSlug: slug, titles: slugToSearchQueries(slug) };
    }
    return { canonicalSlug: slug, titles: slugToSearchQueries(slug) };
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
      if (tr && (tr.iso_639_1 === "ar" || tr.iso_639_1 === "tr") && tr.data) {
        var t = tr.data.title || tr.data.name;
        if (t && String(t).trim() && titles.indexOf(String(t).trim()) === -1) {
          titles.push(String(t).trim());
        }
      }
    }
  }
  var orig = details.original_title || details.original_name;
  var en = details.title || details.name;
  if (orig && titles.indexOf(orig) === -1) titles.push(orig);
  if (en && titles.indexOf(en) === -1) titles.push(en);

  return { titles: titles };
}

function matchEpisodeLinkInHtml(html, sNum, epNum) {
  if (!html) return null;
  var re = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  var m;
  var season1Fallback = null;
  var bareFallback = null;
  while ((m = re.exec(html)) !== null) {
    var href = m[1];
    var decoded = "";
    try { decoded = decodeURIComponent(href); } catch (e) { decoded = href; }
    var text = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    var combined = decoded + " " + text;

    // Explicit season + episode match (English or Arabic)
    var enSE = new RegExp("season[-_\\s]*" + sNum + "[-_\\s]*(?:episode|ep)[-_\\s]*" + epNum + "(?!\\d)", "i");
    var arSE = new RegExp("(?:الموسم|الجزء)[-_\\s]*" + sNum + "[-_\\s]*(?:الحلقة|حلقة)[-_\\s]*" + epNum + "(?!\\d)", "i");
    if (enSE.test(combined) || arSE.test(combined)) {
      return href;
    }

    // Episode-only match (when season is 1 or show page doesn't put season in URL)
    var enE = new RegExp("(?:episode|ep)[-_\\s]*" + epNum + "(?!\\d)", "i");
    var arE = new RegExp("(?:الحلقة|حلقة)[-_\\s]*" + epNum + "(?!\\d)", "i");
    if (enE.test(combined) || arE.test(combined)) {
      var hasOtherSeason = /(?:season|الموسم|الجزء)[-_\\s]*(\d+)/i.exec(combined);
      if (hasOtherSeason && parseInt(hasOtherSeason[1], 10) !== sNum) continue;
      if (sNum === 1 && !season1Fallback) season1Fallback = href;
      if (!bareFallback) bareFallback = href;
    }
  }
  return season1Fallback || bareFallback;
}

function extractSearchCandidateLinks(html, baseUrl, mediaType) {
  var origin = urlOrigin(baseUrl);
  var out = [];
  var seen = {};
  var re = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>/gi;
  var m;
  while ((m = re.exec(html)) !== null) {
    var href = resolveRelativeUrl(baseUrl, m[1]);
    if (!href || href.indexOf(origin) !== 0 || seen[href]) continue;
    var pathOnly = href.slice(origin.length);
    if (!pathOnly || pathOnly === "/") continue;
    if (/^\/(?:wp-|category|tag|genre|page|search|account|about|contact|privacy|disclaimer|terms|dmca|latest-episodes|diziler\/?$|series\/?$|movies\/?$|arsiv\/?$|w-srs\/?$|w-hlqat\/?$|w-mvs\/?$|episodes\/?$)/i.test(pathOnly)) {
      continue;
    }
    seen[href] = true;
    out.push(href);
  }
  // Prioritize show pages for tv, movie pages for movie
  out.sort(function (a, b) {
    function score(u) {
      if (mediaType === "movie") {
        if (/\/(?:watch\/)?movies\//i.test(u) || /فيلم/i.test(decodeIdSlug(u))) return 0;
        return 1;
      }
      if (/\/(?:watch\/tvshows|diziler|series)\//i.test(u)) return 0;
      if (/\/(?:watch\/episodes|الحلقة)/i.test(decodeIdSlug(u))) return 1;
      return 2;
    }
    return score(a) - score(b);
  });
  return out;
}

async function resolveTargetPageOnSite(baseUrl, targetInfo, mediaType, season, episode) {
  var epNum = episode != null ? parseInt(episode, 10) : 1;
  var sNum = season != null ? parseInt(season, 10) : 1;
  var normType = (String(mediaType || "movie").toLowerCase() === "movie") ? "movie" : "tv";

  // 1. Direct slug/URL
  if (targetInfo.customSlug) {
    var slugUrl = targetInfo.customSlug.indexOf("http") === 0
      ? targetInfo.customSlug
      : (baseUrl + "/" + targetInfo.customSlug.replace(/^\/+/, ""));
    if (slugUrl.slice(-1) !== "/" && slugUrl.indexOf("?") === -1) slugUrl += "/";

    // Only apply direct URL if it belongs to this baseUrl (or is a relative path)
    var slugOrigin = urlOrigin(slugUrl);
    if (!slugOrigin || slugOrigin === urlOrigin(baseUrl)) {
      if (normType === "movie" || /\/(?:watch\/)?movies\//i.test(slugUrl)) {
        return slugUrl;
      }
      if (/\/(?:watch\/tvshows|diziler|series)\//i.test(slugUrl)) {
        var showRes = await safeTextFetch(slugUrl);
        if (showRes && showRes.text) {
          var matched = matchEpisodeLinkInHtml(showRes.text, sNum, epNum);
          if (matched) return resolveRelativeUrl(showRes.url, matched);
        }
      }
      if (/\/episodes\//i.test(slugUrl) && episode != null) {
        var rewritten = slugUrl;
        if (/-season-\d+-episode-\d+\/?$/i.test(rewritten)) {
          rewritten = rewritten.replace(/-season-\d+-episode-\d+\/?$/i, "-season-" + sNum + "-episode-" + epNum + "/");
        } else if (/-episode-\d+\/?$/i.test(rewritten)) {
          rewritten = rewritten.replace(/-episode-\d+\/?$/i, "-episode-" + epNum + "/");
        }
        var epCheck = await safeTextFetch(rewritten);
        if (epCheck && epCheck.text && (epCheck.text.indexOf("single-watch-btn") !== -1 || epCheck.text.indexOf("data-watch-url") !== -1 || epCheck.text.indexOf("do=watch") !== -1)) {
          return rewritten;
        }
        // Fallback: fetch original episode page and follow parent /tvshows/ or /diziler/ link
        var origRes = await safeTextFetch(slugUrl);
        if (origRes && origRes.text) {
          var parentM = origRes.text.match(/<a[^>]*href=["']([^"']*\/(?:watch\/tvshows|diziler)\/[^"']+)["']/i);
          if (parentM && parentM[1]) {
            var pRes = await safeTextFetch(resolveRelativeUrl(origRes.url, parentM[1]));
            if (pRes && pRes.text) {
              var epFromParent = matchEpisodeLinkInHtml(pRes.text, sNum, epNum);
              if (epFromParent) return resolveRelativeUrl(pRes.url, epFromParent);
            }
          }
        }
      }
      return slugUrl;
    }
  }

  // 2. Canonical slug probe on 3iskk.xyz / eshq.cam
  if (targetInfo.canonicalSlug && normType === "tv") {
    var cleanCan = targetInfo.canonicalSlug.replace(/^\/+|\/+$/g, "");
    var probeUrls = [
      baseUrl + "/watch/tvshows/serie-" + cleanCan + "/",
      baseUrl + "/diziler/" + cleanCan + "/"
    ];
    for (var p = 0; p < probeUrls.length; p++) {
      var pPage = await safeTextFetch(probeUrls[p]);
      if (pPage && pPage.text) {
        var foundEp = matchEpisodeLinkInHtml(pPage.text, sNum, epNum);
        if (foundEp) return resolveRelativeUrl(pPage.url, foundEp);
      }
    }
  }

  // 3. Search on site using /?s= (works on 3iskk.xyz, eshq.cam, al3sk.online)
  for (var i = 0; i < targetInfo.titles.length; i++) {
    var q = String(targetInfo.titles[i] || "").replace(/[:\-–—]/g, " ").replace(/\s+/g, " ").trim();
    if (!q) continue;
    var searchRes = await safeTextFetch(baseUrl + "/?s=" + encodeURIComponent(q));
    if (!searchRes || !searchRes.text) continue;

    var links = extractSearchCandidateLinks(searchRes.text, searchRes.url || baseUrl, normType);
    for (var j = 0; j < Math.min(links.length, 4); j++) {
      var candUrl = links[j];
      if (normType === "movie") {
        if (/\/(?:watch\/)?movies\//i.test(candUrl) || /فيلم/i.test(decodeIdSlug(candUrl))) {
          return candUrl;
        }
        continue;
      }
      if (/\/(?:watch\/tvshows|diziler|series)\//i.test(candUrl)) {
        var sRes = await safeTextFetch(candUrl);
        if (sRes && sRes.text) {
          var epM = matchEpisodeLinkInHtml(sRes.text, sNum, epNum);
          if (epM) return resolveRelativeUrl(sRes.url, epM);
        }
      } else {
        // Search returned episode links directly (e.g. al3sk.online / eshq.cam)
        var directMatch = matchEpisodeLinkInHtml(searchRes.text, sNum, epNum);
        if (directMatch) return resolveRelativeUrl(searchRes.url, directMatch);
        // Or check if the first episode page links to a parent series
        var epPageRes = await safeTextFetch(candUrl);
        if (epPageRes && epPageRes.text) {
          var epInPage = matchEpisodeLinkInHtml(epPageRes.text, sNum, epNum);
          if (epInPage) return resolveRelativeUrl(epPageRes.url, epInPage);
        }
        return candUrl;
      }
    }
  }
  return null;
}

function qualityRank(q) {
  var m = String(q || "").match(/(\d{3,4})p/i);
  if (m) return parseInt(m[1], 10);
  if (/auto/i.test(String(q || ""))) return 50;
  return 0;
}

function normalizeResolutionToQuality(height) {
  var h = parseInt(height, 10);
  if (!h || isNaN(h)) return "HD";
  if (h >= 1000) return "1080p";
  if (h >= 700) return "720p";
  if (h >= 460) return "480p";
  if (h >= 340) return "360p";
  return h + "p";
}

function bandwidthToQuality(bw) {
  var b = parseInt(bw, 10);
  if (!b || isNaN(b)) return "HD";
  if (b >= 2500000) return "1080p";
  if (b >= 1000000) return "720p";
  if (b >= 500000) return "480p";
  return "360p";
}

function inferQualityFromUrl(url) {
  var m = String(url || "").match(/(?:^|[^\d])(1080|720|480|360|240)p?(?:[^\d]|$)/i);
  return m ? (m[1] + "p") : null;
}

async function expandHlsQualities(masterUrl, referer, serverLabel) {
  var out = [];
  var res = await safeTextFetch(masterUrl, {
    headers: safeHeaders({
      "Referer": referer,
      "Accept": "application/vnd.apple.mpegurl,application/x-mpegURL,*/*"
    })
  });
  if (!res || !res.text || res.text.indexOf("#EXT-X-STREAM-INF") === -1) {
    out.push({
      url: masterUrl,
      referer: referer,
      label: serverLabel || "HLS",
      quality: inferQualityFromUrl(masterUrl) || "Auto",
      type: "hls"
    });
    return out;
  }

  var lines = res.text.split(/\r?\n/);
  var variants = [];
  var seenQ = {};
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line.indexOf("#EXT-X-STREAM-INF:") !== 0) continue;
    var nextUri = "";
    for (var j = i + 1; j < lines.length; j++) {
      var cand = lines[j].trim();
      if (cand && cand.charAt(0) !== "#") {
        nextUri = cand;
        i = j;
        break;
      }
    }
    if (!nextUri) continue;
    var resM = line.match(/RESOLUTION=\d+x(\d+)/i);
    var bwM = line.match(/BANDWIDTH=(\d+)/i);
    var q = resM ? normalizeResolutionToQuality(resM[1]) : (bwM ? bandwidthToQuality(bwM[1]) : "HD");
    var absUri = resolveRelativeUrl(res.url || masterUrl, nextUri);
    if (!absUri || seenQ[q]) continue;
    seenQ[q] = true;
    variants.push({
      url: absUri,
      referer: referer,
      label: (serverLabel || "HLS") + " (" + q + ")",
      quality: q,
      type: "hls"
    });
  }

  if (variants.length > 0) {
    for (var v = 0; v < variants.length; v++) out.push(variants[v]);
    if (variants.length > 1) {
      out.push({
        url: masterUrl,
        referer: referer,
        label: (serverLabel || "HLS") + " (Auto)",
        quality: "Auto",
        type: "hls"
      });
    }
  } else {
    out.push({
      url: masterUrl,
      referer: referer,
      label: serverLabel || "HLS",
      quality: "Auto",
      type: "hls"
    });
  }
  return out;
}

function extractMediaMatchesFromHtml(html, referer, serverLabel) {
  var items = [];
  if (!html) return items;
  var clean = html.replace(/\\\//g, "/");

  // 1. JWPlayer sources array with quality labels
  var jwArrM = clean.match(/sources\s*:\s*\[([\s\S]*?)\]/i);
  if (jwArrM) {
    var objRe = /\{[^}]*file\s*:\s*["']([^"']+)["'][^}]*\}/gi;
    var om;
    while ((om = objRe.exec(jwArrM[1])) !== null) {
      var fileUrl = om[1];
      var lblM = om[0].match(/label\s*:\s*["']([^"']+)["']/i);
      items.push({
        url: fileUrl,
        referer: referer,
        label: serverLabel || "Server",
        quality: lblM ? lblM[1] : inferQualityFromUrl(fileUrl)
      });
    }
  }

  // 2. HTML5 <source src="..." size="720">
  var srcRe = /<source[^>]*src=["']([^"']+)["'][^>]*>/gi;
  var sm;
  while ((sm = srcRe.exec(clean)) !== null) {
    var sizeM = sm[0].match(/(?:size|label)=["']?(\d{3,4}p?)["']?/i);
    items.push({
      url: sm[1],
      referer: referer,
      label: serverLabel || "Direct",
      quality: sizeM ? (sizeM[1].replace(/p$/i, "") + "p") : inferQualityFromUrl(sm[1])
    });
  }

  // 3. Direct m3u8/mp4 URLs
  var direct = clean.match(/https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)[^\s"'<>\\]*/gi) || [];
  for (var j = 0; j < direct.length; j++) {
    items.push({
      url: direct[j],
      referer: referer,
      label: serverLabel || "Direct",
      quality: inferQualityFromUrl(direct[j])
    });
  }
  return items;
}

async function extractMediaFromEmbed(embedUrl, referer, serverLabel) {
  var results = [];
  var r1 = await safeTextFetch(embedUrl, { headers: safeHeaders({ Referer: referer }) });
  if (!r1 || !r1.text) return results;

  var html1 = r1.text.replace(/\\\//g, "/");

  // Direct playback JSON endpoint (ukrcdn.club)
  var pbMatch = html1.match(/https?:\/\/[^"'\s]+\/api\/videos\/[^"'\s]+\/playback[^"'\s]*/i);
  if (pbMatch) {
    var pbJson = await safeJsonFetch(pbMatch[0], { headers: safeHeaders({ Referer: embedUrl }) });
    if (pbJson && pbJson.url) {
      results.push({ url: pbJson.url, referer: embedUrl, label: serverLabel || "UkrCDN" });
    }
  }

  // Packed JS eval
  if (html1.indexOf("function(p,a,c,k,e,d)") !== -1) {
    var unpacked = unpackDeanEdwards(html1);
    if (unpacked) {
      var unpackedItems = extractMediaMatchesFromHtml(unpacked, embedUrl, serverLabel || "3isk Server");
      for (var u = 0; u < unpackedItems.length; u++) results.push(unpackedItems[u]);
    }
  }

  // Direct matches in html1
  var directItems = extractMediaMatchesFromHtml(html1, embedUrl, serverLabel || "Direct");
  for (var d = 0; d < directItems.length; d++) results.push(directItems[d]);

  // Nested iframe (1 level)
  if (results.length === 0) {
    var iframeMatch = html1.match(/<iframe[^>]*src=["']([^"']+)["']/i);
    if (iframeMatch && iframeMatch[1]) {
      var innerUrl = resolveRelativeUrl(r1.url || embedUrl, iframeMatch[1]);
      var r2 = await safeTextFetch(innerUrl, { headers: safeHeaders({ Referer: embedUrl }) });
      if (r2 && r2.text) {
        var html2 = r2.text.replace(/\\\//g, "/");
        var pbMatch2 = html2.match(/https?:\/\/[^"'\s]+\/api\/videos\/[^"'\s]+\/playback[^"'\s]*/i);
        if (pbMatch2) {
          var pbJson2 = await safeJsonFetch(pbMatch2[0], { headers: safeHeaders({ Referer: innerUrl }) });
          if (pbJson2 && pbJson2.url) {
            results.push({ url: pbJson2.url, referer: innerUrl, label: serverLabel || "UkrCDN" });
          }
        }
        if (html2.indexOf("function(p,a,c,k,e,d)") !== -1) {
          var unpacked2 = unpackDeanEdwards(html2);
          if (unpacked2) {
            var unpackedItems2 = extractMediaMatchesFromHtml(unpacked2, innerUrl, serverLabel || "3isk Embed");
            for (var u2 = 0; u2 < unpackedItems2.length; u2++) results.push(unpackedItems2[u2]);
          }
        }
        var directItems2 = extractMediaMatchesFromHtml(html2, innerUrl, serverLabel || "3isk Direct");
        for (var d2 = 0; d2 < directItems2.length; d2++) results.push(directItems2[d2]);
      }
    }
  }

  return results;
}

// Extractor for 3shq.net (<a class="single-watch-btn" href="...//see"> -> ?embed=true&id=...&serv=0..3) and 3iskk.xyz (2-step POST)
async function extract3iskkMedia(html0, epUrl) {
  var watchAnchorM = html0.match(/<a[^>]*class=["'][^"']*single-watch-btn[^"']*["'][^>]*href=["']([^"']+)["']/i) ||
                     html0.match(/<a[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*single-watch-btn[^"']*["']/i);
  if (watchAnchorM && watchAnchorM[1]) {
    var epOrigM = String(epUrl || "").match(/^(https?:\/\/[^/]+)/i);
    var epOrig = epOrigM ? epOrigM[1] : "";
    var watchUrl = watchAnchorM[1].indexOf("http") === 0 ? watchAnchorM[1] : (epOrig + "/" + watchAnchorM[1].replace(/^\/+/, ""));
    var wRes = await safeTextFetch(watchUrl, { headers: { "Referer": epUrl } });
    if (wRes && wRes.text) {
      var ifrM = wRes.text.match(/<iframe[^>]*src=["']([^"']*\?embed=true&(?:amp;)?id=(\d+)[^"']*)["']/i);
      if (ifrM && ifrM[2]) {
        var embBase = ifrM[1].replace(/&amp;/g, "&").replace(/([?&]serv=)\d+/i, "");
        var sep = embBase.indexOf("?") !== -1 ? "&" : "?";
        var wOrigin = (wRes.url || watchUrl).match(/^(https?:\/\/[^/]+)/i);
        var baseOrig = wOrigin ? wOrigin[1] : "";
        var servUrls = [0, 1, 2, 3].map(function (s) {
          var u = embBase.indexOf("http") === 0 ? embBase : (baseOrig + "/" + embBase.replace(/^\/+/, ""));
          return u + sep + "serv=" + s;
        });
        var servPages = await Promise.all(servUrls.map(function (su) {
          return safeTextFetch(su, { headers: { "Referer": wRes.url || watchUrl } });
        }));
        var embTargets = [];
        for (var sp = 0; sp < servPages.length; sp++) {
          if (!servPages[sp] || !servPages[sp].text) continue;
          var innerIfr = servPages[sp].text.match(/<iframe[^>]*src=["']([^"']+)["']/i);
          if (innerIfr && innerIfr[1]) {
            var iu = innerIfr[1];
            if (iu.indexOf("//") === 0) iu = "https:" + iu;
            else if (iu.indexOf("http") !== 0) iu = baseOrig + "/" + iu.replace(/^\/+/, "");
            embTargets.push({ url: iu, ref: servUrls[sp], idx: sp + 1 });
          }
        }
        if (embTargets.length > 0) {
          var resLists = await Promise.all(embTargets.map(function (t) {
            return extractMediaFromEmbed(t.url, t.ref, "Server " + t.idx);
          }));
          var outItems = [];
          for (var rl = 0; rl < resLists.length; rl++) {
            for (var ri = 0; ri < resLists[rl].length; ri++) outItems.push(resLists[rl][ri]);
          }
          if (outItems.length > 0) return outItems;
        }
      }
    }
  }

  var btnIdx = html0.indexOf("single-watch-btn");
  if (btnIdx === -1) return [];

  var formStart = html0.lastIndexOf("<form", btnIdx);
  var formHtml = html0.slice(Math.max(0, formStart), btnIdx + 250);
  var actionMatch = formHtml.match(/<form[^>]*action=["']([^"']+)["']/i);
  if (!actionMatch || !actionMatch[1]) return [];

  var actionUrl = actionMatch[1];
  var formPairs = [];
  var inputRegex = /<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi;
  var m;
  while ((m = inputRegex.exec(formHtml)) !== null) {
    formPairs.push(encodeURIComponent(m[1]) + "=" + encodeURIComponent(m[2]));
  }
  formPairs.push("submit=submit");

  var r1 = await safeTextFetch(actionUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Referer": epUrl
    },
    body: formPairs.join("&")
  });
  if (!r1 || !r1.text) return [];

  var myUrlMatch = r1.text.match(/var\s+myUrl\s*=\s*["']([^"']+)["']/i);
  var newsMatch = r1.text.match(/myInput\.value\s*=\s*["']([^"']+)["']/i);
  if (!myUrlMatch || !newsMatch) return [];

  var nextPost = myUrlMatch[1];
  var newsVal = newsMatch[1];
  var body2 = "news=" + encodeURIComponent(newsVal) + "&u=&submit=submit";

  var r2 = await safeTextFetch(nextPost, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Referer": r1.url || actionUrl
    },
    body: body2
  });
  if (!r2 || !r2.text) return [];

  var iframeMatch = r2.text.match(/<iframe[^>]*src=["']([^"']+)["']/i);
  if (!iframeMatch || !iframeMatch[1]) return [];

  var baseIframeSrc = iframeMatch[1];
  var embedUrls = [baseIframeSrc];
  var embedPattern = baseIframeSrc.match(/^(https?:\/\/[^/]+\/embed\/)(\d+)\/(.*)$/i);
  if (embedPattern) {
    embedUrls = [];
    for (var sNum = 1; sNum <= 3; sNum++) {
      embedUrls.push(embedPattern[1] + sNum + "/" + embedPattern[3]);
    }
  }

  var all = [];
  for (var idx = 0; idx < embedUrls.length; idx++) {
    var items = await extractMediaFromEmbed(embedUrls[idx], r2.url || nextPost, "Server " + (idx + 1));
    for (var k = 0; k < items.length; k++) all.push(items[k]);
  }
  return all;
}

// Extractor for eshq.cam (data-watch-url / data-embed / go.php -> proxy.php)
async function extractEshqMedia(html0, epUrl, baseUrl) {
  var origin = urlOrigin(epUrl) || baseUrl;
  var goIds = [];
  var seenId = {};

  function collectGoIds(html) {
    var re = /go\.php\?id=(\d+)/gi;
    var m;
    while ((m = re.exec(html)) !== null) {
      if (!seenId[m[1]]) {
        seenId[m[1]] = true;
        goIds.push(m[1]);
      }
    }
  }

  collectGoIds(html0);
  var watchM = html0.match(/data-watch-url=["']([^"']+)["']/i);
  if (watchM && watchM[1]) {
    var wUrl = resolveRelativeUrl(epUrl, watchM[1].replace(/&#038;/g, "&"));
    var wRes = await safeTextFetch(wUrl, { headers: safeHeaders({ Referer: epUrl }) });
    if (wRes && wRes.text) collectGoIds(wRes.text);
  }

  if (goIds.length === 0) return [];

  var all = [];
  for (var i = 0; i < goIds.length; i++) {
    var vidId = goIds[i];
    for (var serv = 0; serv <= 4; serv++) {
      var proxyUrl = origin + "/proxy.php?id=" + vidId + "&serv=" + serv + "&emb=true";
      var goRef = origin + "/go.php?id=" + vidId + "&serv=" + serv;
      var data = await safeJsonFetch(proxyUrl, { headers: safeHeaders({ Referer: goRef }) });
      if (!data || !data.success) continue;
      if (data.stream_url && (data.type === "hls" || data.type === "mp4")) {
        all.push({
          url: data.stream_url,
          referer: data.iframe_url || goRef,
          label: "Eshq S" + (serv + 1),
          quality: inferQualityFromUrl(data.stream_url)
        });
      } else if (data.iframe_url) {
        var embItems = await extractMediaFromEmbed(data.iframe_url, goRef, "Eshq S" + (serv + 1));
        for (var k = 0; k < embItems.length; k++) all.push(embItems[k]);
      }
    }
  }
  return all;
}

// Extractor for al3sk.online (?do=watch -> anaplayer / iframes)
async function extractAl3skMedia(html0, epUrl) {
  var watchHtml = html0;
  var watchUrl = epUrl;

  if (epUrl.indexOf("do=watch") === -1) {
    var dwM = html0.match(/<a[^>]*href=["']([^"']*do=watch[^"']*)["']/i);
    var targetWatch = dwM ? resolveRelativeUrl(epUrl, dwM[1]) : (epUrl + (epUrl.indexOf("?") === -1 ? "?do=watch" : "&do=watch"));
    var wRes = await safeTextFetch(targetWatch, { headers: safeHeaders({ Referer: epUrl }) });
    if (wRes && wRes.text) {
      watchHtml = wRes.text;
      watchUrl = wRes.url || targetWatch;
    }
  }

  var iframeUrls = [];
  var seenIfr = {};
  var ifrRe = /<iframe[^>]*src=["']([^"']+)["']/gi;
  var im;
  while ((im = ifrRe.exec(watchHtml)) !== null) {
    var u = resolveRelativeUrl(watchUrl, im[1]);
    if (u && !seenIfr[u]) {
      seenIfr[u] = true;
      iframeUrls.push(u);
    }
  }

  var all = [];
  for (var i = 0; i < iframeUrls.length; i++) {
    var iu = iframeUrls[i];
    if (iu.indexOf("albaplayer") !== -1 || iu.indexOf("anaplayer") !== -1) {
      for (var serv = 0; serv <= 2; serv++) {
        var sep = iu.indexOf("?") === -1 ? "?" : "&";
        var servUrl = iu.indexOf("serv=") === -1 ? (iu + sep + "serv=" + serv) : iu;
        var items = await extractMediaFromEmbed(servUrl, watchUrl, "Al3sk S" + (serv + 1));
        for (var k = 0; k < items.length; k++) all.push(items[k]);
        if (iu.indexOf("serv=") !== -1) break;
      }
    } else {
      var items2 = await extractMediaFromEmbed(iu, watchUrl, "Al3sk S" + (i + 1));
      for (var k2 = 0; k2 < items2.length; k2++) all.push(items2[k2]);
    }
  }
  return all;
}

async function extractMediaFromPage(pageUrl, baseUrl) {
  var r0 = await safeTextFetch(pageUrl);
  if (!r0 || !r0.text) return [];
  var html0 = r0.text;
  var finalUrl = r0.url || pageUrl;

  if (html0.indexOf("data-watch-url") !== -1 || html0.indexOf("go.php?id=") !== -1) {
    var eshqItems = await extractEshqMedia(html0, finalUrl, baseUrl);
    if (eshqItems.length > 0) return eshqItems;
  }
  if (html0.indexOf("do=watch") !== -1 || html0.indexOf("albaplayer") !== -1 || finalUrl.indexOf("al3sk") !== -1) {
    var alItems = await extractAl3skMedia(html0, finalUrl);
    if (alItems.length > 0) return alItems;
  }
  if (html0.indexOf("single-watch-btn") !== -1) {
    var iskItems = await extract3iskkMedia(html0, finalUrl);
    if (iskItems.length > 0) return iskItems;
  }
  return await extractMediaFromEmbed(finalUrl, baseUrl + "/", "3isk");
}

async function buildStreamsFromMediaItems(rawItems, baseUrl) {
  var expanded = [];
  var seenRaw = {};

  for (var i = 0; i < rawItems.length; i++) {
    var item = rawItems[i];
    if (!item || !item.url || seenRaw[item.url]) continue;
    seenRaw[item.url] = true;

    if (item.url.indexOf(".m3u8") !== -1) {
      var hlsVariants = await expandHlsQualities(item.url, item.referer || baseUrl + "/", item.label || "3isk");
      for (var v = 0; v < hlsVariants.length; v++) expanded.push(hlsVariants[v]);
    } else {
      expanded.push({
        url: item.url,
        referer: item.referer || baseUrl + "/",
        label: item.label || "3isk",
        quality: item.quality || inferQualityFromUrl(item.url) || "HD",
        type: "mp4"
      });
    }
  }

  var streams = [];
  var seenUrl = {};
  for (var j = 0; j < expanded.length; j++) {
    var s = expanded[j];
    if (!s || !s.url || seenUrl[s.url]) continue;
    seenUrl[s.url] = true;
    var q = s.quality || "HD";
    var isHls = s.type === "hls" || s.url.indexOf(".m3u8") !== -1;
    var refUrl = s.referer || baseUrl + "/";
    var refOrig = urlOrigin(refUrl);
    var streamHdrs = {
      "User-Agent": USER_AGENT,
      "Referer": refUrl
    };
    if (refOrig) streamHdrs["Origin"] = refOrig;
    streams.push({
      name: PROVIDER_NAME + " - " + (s.label || q),
      title: "3isk (\u0642\u0635\u0629 \u0639\u0634\u0642) \u2022 " + q + " (" + (isHls ? "HLS" : "MP4") + ")",
      url: s.url,
      quality: q,
      language: "ar",
      provider: "3isk",
      type: isHls ? "hls" : "mp4",
      headers: safeHeaders(streamHdrs),
      subtitles: []
    });
  }

  streams.sort(function (a, b) {
    return qualityRank(b.quality) - qualityRank(a.quality);
  });
  return streams;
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
    var primaryBase = await resolveMainUrl();
    var targetInfo = await resolveTmdbTitles(tmdbId, mediaType);

    var sites = [primaryBase];
    var allCandidates = candidateUrls();
    for (var i = 0; i < allCandidates.length; i++) {
      if (sites.indexOf(allCandidates[i]) === -1) sites.push(allCandidates[i]);
    }

    // If customSlug points to a specific mirror, try that mirror first
    if (targetInfo.customSlug && targetInfo.customSlug.indexOf("http") === 0) {
      var slugOrigin = urlOrigin(targetInfo.customSlug);
      if (slugOrigin && sites.indexOf(slugOrigin) !== -1) {
        sites = [slugOrigin].concat(sites.filter(function (u) { return u !== slugOrigin; }));
      }
    }

    for (var sIdx = 0; sIdx < sites.length; sIdx++) {
      var baseUrl = sites[sIdx];
      var pageUrl = await resolveTargetPageOnSite(baseUrl, targetInfo, mediaType, season, episode);
      if (!pageUrl) continue;

      var rawItems = await extractMediaFromPage(pageUrl, baseUrl);
      if (!rawItems || rawItems.length === 0) continue;

      var streams = await buildStreamsFromMediaItems(rawItems, baseUrl);
      if (streams.length > 0) return streams;
    }

    return [];
  } catch (err) {
    console.error("[3isk] getStreams error: " + (err && err.message ? err.message : err));
    return [];
  }
}

function onSettings() {
  return [
    {
      type: "header",
      label: "3isk | \u0642\u0635\u0629 \u0639\u0634\u0642 Settings"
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

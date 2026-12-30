/**
 * Akwam | أكوام - Nuvio JS Provider
 * Repository: https://github.com/SafaaSalam/Arabic-Nuvio
 *
 * Compatible with:
 * - NuvioTV (QuickJS 1.0.5)
 * - NuvioMobile (QuickJS 1.0.15)
 */

var DEFAULT_MAIN_URL = "https://akwam.ss";
var FALLBACK_URLS = ["https://akwam.ss"];
var DOMAIN_CACHE = null;
var DOMAIN_PROBED = false;
var DEFAULT_TMDB_API_KEY = "8265bd1679663a7ea12ac168da84d2e8";
var PROVIDER_NAME = "Akwam | \u0623\u0643\u0648\u0627\u0645";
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
  var list = [DEFAULT_MAIN_URL];
  for (var i = 0; i < FALLBACK_URLS.length; i++) {
    if (FALLBACK_URLS[i] && list.indexOf(FALLBACK_URLS[i]) === -1) list.push(FALLBACK_URLS[i]);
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

async function resolveTargetInfo(rawId, mediaType) {
  var idStr = String(rawId || "").trim();
  if (idStr.indexOf("akwam_") === 0) {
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

  var rawDate = details.release_date || details.first_air_date || "";
  var ym = String(rawDate).match(/^(\d{4})/);
  return { titles: titles, year: ym ? ym[1] : null };
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    var idParts = String(tmdbId || "").split(":");
    if (idParts.length >= 3) {
      if (season == null && /^\d+$/.test(idParts[1])) season = parseInt(idParts[1], 10);
      if (episode == null && /^\d+$/.test(idParts[2])) episode = parseInt(idParts[2], 10);
      tmdbId = idParts[0];
    }
    var normalizedType = (String(mediaType || "movie").toLowerCase() === "movie") ? "movie" : "tv";
    var boot = await Promise.all([
      resolveMainUrl(),
      resolveTargetInfo(tmdbId, normalizedType)
    ]);
    var mainUrl = boot[0];
    var targetInfo = boot[1];
    var itemUrl = null;

    if (targetInfo.customSlug) {
      itemUrl = targetInfo.customSlug.indexOf("http") === 0
        ? targetInfo.customSlug
        : (mainUrl + "/" + targetInfo.customSlug.replace(/^\/+/, ""));
    } else if (targetInfo.titles && targetInfo.titles.length > 0) {
      var searchHits = await Promise.all(targetInfo.titles.slice(0, 3).map(function (rawTitle) {
        var q = String(rawTitle || "").replace(/[:\-–—]/g, " ").replace(/\s+/g, " ").trim();
        if (!q) return Promise.resolve(null);
        var searchUrl = mainUrl + "/search?q=" + encodeURIComponent(q) + (normalizedType === "movie" ? "&section=movie" : "&section=series");
        return safeTextFetch(searchUrl, { timeoutMs: 3200 }).then(function (sRes) {
          if (!sRes || !sRes.text) return null;
          var normQ = q.toLowerCase();
          var qWords = normQ.split(/\s+/).filter(function (w) { return w.length >= 2; });
          var entryRegex = /<h3[^>]*class=["'][^"']*entry-title[^"']*["'][^>]*>\s*<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
          var em;
          var bestHref = null;
          var bestScore = -1;
          while ((em = entryRegex.exec(sRes.text)) !== null) {
            var href = em[1];
            if (normalizedType === "movie" && href.indexOf("/movie/") === -1) continue;
            if (normalizedType !== "movie" && href.indexOf("/series/") === -1 && href.indexOf("/shows/") === -1) continue;
            var titleText = em[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
            var hay = titleText + " " + href.toLowerCase();
            var score = 0;
            if (hay.indexOf(normQ) !== -1) score += 100;
            for (var wi = 0; wi < qWords.length; wi++) {
              if (hay.indexOf(qWords[wi]) !== -1) score += 10;
            }
            if (score > bestScore) {
              bestScore = score;
              bestHref = href;
            }
          }
          return (bestHref && bestScore >= 10) ? { href: bestHref, score: bestScore } : null;
        });
      }));
      var topHit = null;
      for (var hi = 0; hi < searchHits.length; hi++) {
        if (searchHits[hi] && (!topHit || searchHits[hi].score > topHit.score)) topHit = searchHits[hi];
      }
      if (topHit) itemUrl = topHit.href;
    }

    if (!itemUrl) return [];

    var itemRes = await safeTextFetch(itemUrl);
    if (!itemRes || !itemRes.text) return [];
    var pageHtml = itemRes.text;

    if (normalizedType === "tv" && pageHtml.indexOf("/episode/") !== -1) {
      var targetEp = episode != null ? parseInt(episode, 10) : 1;
      var epLinks = [];
      var epRegex = /<a[^>]*href=["'](https?:\/\/[^"']*\/episode\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      var epM;
      while ((epM = epRegex.exec(pageHtml)) !== null) {
        var epHref = epM[1];
        var epTitle = epM[2].replace(/<[^>]+>/g, "").trim();
        var numMatch = epTitle.match(/(?:الحلقة|حلقة|Episode)\s*:?\s*(\d+)/i) || epHref.match(/\/episode\/\d+\/[^/]+\/[^/]+-(\d+)$/i);
        epLinks.push({
          url: epHref,
          ep: numMatch ? parseInt(numMatch[1], 10) : null
        });
      }
      var chosenEpUrl = null;
      for (var j = 0; j < epLinks.length; j++) {
        if (epLinks[j].ep === targetEp) {
          chosenEpUrl = epLinks[j].url;
          break;
        }
      }
      if (!chosenEpUrl && epLinks.length > 0) {
        chosenEpUrl = epLinks[0].url;
      }
      if (chosenEpUrl) {
        var epPageRes = await safeTextFetch(chosenEpUrl, { headers: safeHeaders({ Referer: itemRes.url }) });
        if (epPageRes && epPageRes.text) {
          pageHtml = epPageRes.text;
        }
      }
    }

    // Collect /watch/ links on the page
    var watchUrls = [];
    var watchRegex = /href=["'](https?:\/\/[^"']*\/watch\/\d+\/[^"']+)["']/gi;
    var wm;
    while ((wm = watchRegex.exec(pageHtml)) !== null) {
      if (watchUrls.indexOf(wm[1]) === -1) {
        watchUrls.push(wm[1]);
      }
    }

    var streams = [];
    var seenMedia = {};

    var watchPages = await Promise.all(watchUrls.slice(0, 3).map(function (wUrl) {
      return safeTextFetch(wUrl, { headers: safeHeaders({ Referer: itemRes.url }), timeoutMs: 3200 })
        .then(function (wRes) { return { wUrl: wUrl, wRes: wRes }; });
    }));

    for (var wIdx = 0; wIdx < watchPages.length; wIdx++) {
      var wUrl = watchPages[wIdx].wUrl;
      var wRes = watchPages[wIdx].wRes;
      if (!wRes || !wRes.text) continue;

      var srcRegex = /<source[^>]*src=["']([^"']+)["'][^>]*>/gi;
      var sm;
      while ((sm = srcRegex.exec(wRes.text)) !== null) {
        var tag = sm[0];
        var mediaUrl = sm[1].trim().replace(/ /g, "%20");
        // Matches re-3arabi Akwam.kt: *.dl365s.com / downet.net serve an incomplete TLS chain on HTTPS.
        if (/^https:\/\/[^/]*(?:dl365s\.com|downet\.net)\//i.test(mediaUrl)) {
          mediaUrl = mediaUrl.replace(/^https:\/\//i, "http://");
        }
        if (!mediaUrl || seenMedia[mediaUrl]) continue;
        seenMedia[mediaUrl] = true;

        var sizeM = tag.match(/size=["']?(\d+)["']?/i) || mediaUrl.match(/\.(\d{3,4})p\./i);
        var qLabel = sizeM ? (sizeM[1] + "p") : "720p";

        streams.push({
          name: PROVIDER_NAME + " - " + qLabel,
          title: "Akwam \u2022 " + qLabel + " (MP4 Direct)",
          url: mediaUrl,
          quality: qLabel,
          language: "ar",
          provider: "akwam",
          type: "mp4",
          headers: safeHeaders({
            "User-Agent": USER_AGENT,
            "Referer": wRes.url || wUrl
          }),
          subtitles: []
        });
      }
    }

    return streams;
  } catch (err) {
    console.error("[Akwam] getStreams error: " + (err && err.message ? err.message : err));
    return [];
  }
}

function onSettings() {
  return [
    {
      type: "header",
      label: "Akwam | \u0623\u0643\u0648\u0627\u0645 Settings"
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

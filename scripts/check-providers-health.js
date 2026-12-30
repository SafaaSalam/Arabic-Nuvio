/**
 * Provider Health Check & status.json Generator
 *
 * Tests every provider in providers/ (excluding the unified arabic-nuvio.js aggregator)
 * against a sample query, probes candidate domains when no streams are returned,
 * logs dead domains / broken scrapers / likely selector changes, and writes status.json
 * so the Worker and unified provider can skip dead providers during universal scraping.
 *
 * Usage:
 *   node scripts/check-providers-health.js [--out status.json] [--timeout 15000] [--concurrency 6]
 */

const fs = require("fs");
const path = require("path");

const DEFAULT_OUT = path.resolve(__dirname, "..", "status.json");
const DEFAULT_PROVIDERS_DIR = path.resolve(__dirname, "..", "providers");
const DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const IGNORE_DOMAIN_RE = /(?:themoviedb\.org|image\.tmdb\.org|imdb\.com|media-imdb\.com|metahub\.space|anilist\.co|github\.com|githubusercontent\.com|googleapis\.com|cloudflare\.com|w3\.org|schema\.org|example\.com|localhost|127\.0\.0\.1|workers\.dev)/i;

// Map niche-catalog providers to their content category so health checks test
// each provider against titles it actually carries instead of only one Hollywood movie.
const PROVIDER_CATEGORIES = {
  anime4up: "anime",
  animerco: "anime",
  "3isk": "turkish",
  eseek: "turkish",
  krmzy: "turkish",
  aia2tv: "asian",
  qdrama: "asian",
  lodynet: "asian",
  alooytv: "arabic_tv",
  bristege: "arabic_tv",
  myseed: "arabic_tv",
};

const CATEGORY_SAMPLE_QUERIES = {
  general: [
    { tmdbId: "157336", imdbId: "tt0816692", type: "movie", season: null, episode: null, title: "Interstellar" },
    { tmdbId: "866398", imdbId: "tt15314262", type: "movie", season: null, episode: null, title: "The Beekeeper" },
  ],
  anime: [
    { tmdbId: "85937", imdbId: "tt9335498", type: "tv", season: 1, episode: 1, title: "Demon Slayer" },
    { tmdbId: "1429", imdbId: "tt2560140", type: "tv", season: 1, episode: 1, title: "Attack on Titan" },
  ],
  turkish: [
    { tmdbId: "274556", imdbId: "tt34125164", type: "tv", season: 1, episode: 1, title: "Uzak Sehir" },
    { tmdbId: "95594", imdbId: "tt11093794", type: "tv", season: 1, episode: 1, title: "Kurulus: Osman" },
  ],
  asian: [
    { tmdbId: "215720", imdbId: "tt27668559", type: "tv", season: 1, episode: 1, title: "Queen of Tears" },
    { tmdbId: "1399", imdbId: "tt0944947", type: "tv", season: 1, episode: 1, title: "Game of Thrones" },
  ],
  arabic_tv: [
    { tmdbId: "93405", imdbId: "tt10919420", type: "tv", season: 1, episode: 1, title: "Squid Game" },
    { tmdbId: "72295", imdbId: "tt7015524", type: "tv", season: 1, episode: 1, title: "Al Hayba" },
  ],
};

function getQueriesForProvider(id, opts) {
  const category = PROVIDER_CATEGORIES[String(id || "").toLowerCase()] || "general";
  if (opts.noCategoryQueries) {
    return {
      category,
      queries: [{ tmdbId: opts.tmdbId, imdbId: opts.imdbId, type: opts.type, season: null, episode: null, title: opts.title }],
    };
  }
  if (category !== "general") {
    return { category, queries: CATEGORY_SAMPLE_QUERIES[category] };
  }
  const primary = { tmdbId: opts.tmdbId, imdbId: opts.imdbId, type: opts.type, season: null, episode: null, title: opts.title };
  const queries = [primary];
  for (const fb of CATEGORY_SAMPLE_QUERIES.general) {
    if (String(fb.tmdbId) !== String(primary.tmdbId)) queries.push(fb);
  }
  return { category, queries };
}

function parseArgs(argv) {
  const opts = {
    out: DEFAULT_OUT,
    providersDir: DEFAULT_PROVIDERS_DIR,
    timeoutMs: 15000,
    concurrency: 6,
    imdbId: "tt0816692",
    tmdbId: "157336",
    type: "movie",
    title: "Interstellar",
    noCategoryQueries: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out" && argv[i + 1]) opts.out = path.resolve(argv[++i]);
    else if (a === "--providers-dir" && argv[i + 1]) opts.providersDir = path.resolve(argv[++i]);
    else if (a === "--timeout" && argv[i + 1]) opts.timeoutMs = Math.max(1000, parseInt(argv[++i], 10) || 15000);
    else if (a === "--concurrency" && argv[i + 1]) opts.concurrency = Math.max(1, parseInt(argv[++i], 10) || 6);
    else if (a === "--imdb" && argv[i + 1]) opts.imdbId = argv[++i];
    else if (a === "--tmdb" && argv[i + 1]) opts.tmdbId = argv[++i];
    else if (a === "--type" && argv[i + 1]) opts.type = argv[++i];
    else if (a === "--title" && argv[i + 1]) opts.title = argv[++i];
    else if (a === "--no-category-queries") opts.noCategoryQueries = true;
  }
  return opts;
}

function extractCandidateDomains(sourceText) {
  const seen = new Set();
  const out = [];
  const re = /https?:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:\/[^"'`\s\\)]*)?/gi;
  let m;
  while ((m = re.exec(String(sourceText || ""))) !== null) {
    try {
      const origin = new URL(m[0]).origin;
      if (IGNORE_DOMAIN_RE.test(origin) || seen.has(origin)) continue;
      seen.add(origin);
      out.push(origin);
      if (out.length >= 4) break;
    } catch (_) {}
  }
  return out;
}

async function withTimeout(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label || "Operation"} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function probeDomain(origin, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(origin + "/", {
      method: "GET",
      redirect: "follow",
      headers: { "User-Agent": DEFAULT_UA, Accept: "text/html,*/*" },
      signal: controller.signal,
    });
    const status = res ? res.status : 0;
    // Any 2xx, 3xx, 401, 403, 429 indicates the origin is alive (possibly WAF/geo-fenced)
    const alive = status >= 200 && status < 500 && status !== 404 && status !== 410;
    return { origin, alive, httpStatus: status, error: null };
  } catch (err) {
    return {
      origin,
      alive: false,
      httpStatus: 0,
      error: err && err.name === "AbortError" ? "timeout" : String((err && err.message) || err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function classifyProviderResult({ loadError, runtimeError, streams, domainProbes }) {
  if (loadError) {
    return { status: "broken_scraper", reason: `Load error: ${loadError}` };
  }
  if (Array.isArray(streams) && streams.some((s) => s && s.url && /^https?:\/\//i.test(String(s.url)))) {
    return { status: "healthy", reason: "Returned playable stream URL(s)" };
  }
  if (runtimeError) {
    return { status: "broken_scraper", reason: `Runtime error: ${runtimeError}` };
  }
  if (Array.isArray(domainProbes) && domainProbes.length > 0) {
    const aliveProbe = domainProbes.find((p) => p.alive);
    if (aliveProbe) {
      return {
        status: "degraded",
        reason: aliveProbe.httpStatus === 403 || aliveProbe.httpStatus === 429
          ? `Domain reachable (HTTP ${aliveProbe.httpStatus}, likely WAF/geo-block)`
          : `Domain reachable (HTTP ${aliveProbe.httpStatus}) but 0 streams returned (check selectors or catalog match)`,
      };
    }
    const summary = domainProbes.map((p) => `${p.origin} (${p.httpStatus || p.error || "unreachable"})`).join(", ");
    return { status: "dead_domain", reason: `All domains unreachable: ${summary}` };
  }
  return { status: "degraded", reason: "0 streams returned (no probeable domain found)" };
}

async function checkSingleProvider(filePath, opts) {
  const filename = path.basename(filePath);
  const id = filename.replace(/\.js$/i, "");
  const start = Date.now();
  let sourceText = "";
  let domains = [];
  let loadError = null;
  let runtimeError = null;
  let streams = [];
  let domainProbes = [];

  try {
    sourceText = fs.readFileSync(filePath, "utf8");
    domains = extractCandidateDomains(sourceText);
  } catch (err) {
    loadError = String((err && err.message) || err);
  }

  let mod = null;
  if (!loadError) {
    try {
      delete require.cache[require.resolve(filePath)];
      mod = require(filePath);
      if (!mod || typeof mod.getStreams !== "function") {
        loadError = "Missing exported getStreams() function";
      }
    } catch (err) {
      loadError = String((err && err.message) || err);
    }
  }

  const { category, queries } = getQueriesForProvider(id, opts);
  let testedQuery = queries[0];

  if (!loadError && mod) {
    for (let qi = 0; qi < queries.length; qi++) {
      const q = queries[qi];
      testedQuery = q;
      const elapsed = Date.now() - start;
      const remaining = opts.timeoutMs - elapsed;
      if (remaining < 1500) break;
      try {
        const res = await withTimeout(
          Promise.resolve(mod.getStreams(q.tmdbId, q.type, q.season, q.episode)),
          remaining,
          `${id}.getStreams`
        );
        const list = Array.isArray(res) ? res : [];
        if (list.some((s) => s && s.url && /^https?:\/\//i.test(String(s.url)))) {
          streams = list;
          runtimeError = null;
          break;
        }
      } catch (err) {
        runtimeError = String((err && err.message) || err);
        break;
      }
    }
  }

  const hasValidStream = streams.some((s) => s && s.url && /^https?:\/\//i.test(String(s.url)));
  if (!hasValidStream && domains.length > 0 && !loadError) {
    domainProbes = await Promise.all(domains.map((d) => probeDomain(d, Math.min(opts.timeoutMs, 6000))));
  }

  const classified = classifyProviderResult({ loadError, runtimeError, streams, domainProbes });
  const primaryProbe = domainProbes.find((p) => p.alive) || domainProbes[0] || null;

  return {
    id,
    category,
    testedQuery: testedQuery ? `${testedQuery.title} (${testedQuery.tmdbId})` : null,
    file: `providers/${filename}`,
    status: classified.status,
    streams: streams.filter((s) => s && s.url).length,
    latencyMs: Date.now() - start,
    domain: (primaryProbe && primaryProbe.origin) || domains[0] || null,
    httpStatus: primaryProbe ? primaryProbe.httpStatus : null,
    reason: classified.reason,
  };
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function run() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  const runners = [];
  for (let i = 0; i < Math.min(concurrency, items.length); i++) runners.push(run());
  await Promise.all(runners);
  return results;
}

async function runHealthCheck(rawOpts = {}) {
  const opts = {
    out: DEFAULT_OUT,
    providersDir: DEFAULT_PROVIDERS_DIR,
    timeoutMs: 15000,
    concurrency: 6,
    imdbId: "tt0816692",
    tmdbId: "157336",
    type: "movie",
    title: "Interstellar",
    noCategoryQueries: false,
    writeFile: true,
    quiet: false,
    ...rawOpts,
  };

  const files = fs
    .readdirSync(opts.providersDir)
    .filter((f) => f.endsWith(".js") && f !== "arabic-nuvio.js")
    .sort()
    .map((f) => path.join(opts.providersDir, f));

  if (!opts.quiet) {
    console.log(
      `Checking ${files.length} providers (default: "${opts.title}" TMDB ${opts.tmdbId} / ${opts.imdbId}${opts.noCategoryQueries ? "" : ", category-aware"})...`
    );
  }

  const results = await runPool(files, opts.concurrency, async (fp) => {
    const r = await checkSingleProvider(fp, opts);
    if (!opts.quiet) {
      const badge =
        r.status === "healthy" ? "[OK]"
          : r.status === "degraded" ? "[WARN]"
            : r.status === "dead_domain" ? "[DEAD]"
              : "[ERR]";
      const tag = r.category && r.category !== "general" ? ` [${r.category}]` : "";
      console.log(`${badge} ${r.id}${tag} (${r.latencyMs}ms, ${r.streams} streams, ${r.testedQuery || "-"}) — ${r.reason}`);
    }
    return r;
  });

  const providers = {};
  const deadProviders = [];
  const summary = { total: results.length, healthy: 0, degraded: 0, dead_domain: 0, broken_scraper: 0 };

  // These providers are geo-restricted to Iraq, so unreachable checks from CI should not
  // disable them for end users in Iraq.
  const GEO_RESTRICTED_PROVIDERS = new Set(["cinemana", "cee"]);

  for (const r of results) {
    providers[r.id] = r;
    summary[r.status] = (summary[r.status] || 0) + 1;
    const isGeoDead = r.status === "dead_domain" && GEO_RESTRICTED_PROVIDERS.has(String(r.id || "").toLowerCase());
    if ((r.status === "dead_domain" && !isGeoDead) || r.status === "broken_scraper") {
      deadProviders.push(r.id);
    }
  }

  const payload = {
    updatedAt: new Date().toISOString(),
    sampleQuery: {
      imdbId: opts.imdbId,
      tmdbId: opts.tmdbId,
      type: opts.type,
      title: opts.title,
    },
    summary,
    deadProviders,
    providers,
  };

  if (opts.writeFile && opts.out) {
    fs.writeFileSync(opts.out, JSON.stringify(payload, null, 2) + "\n", "utf8");
  }

  if (!opts.quiet) {
    console.log(
      `\nSummary: ${summary.healthy} healthy, ${summary.degraded} degraded, ${summary.dead_domain} dead_domain, ${summary.broken_scraper} broken_scraper (total ${summary.total})`
    );
    if (deadProviders.length > 0) {
      console.log(`Dead/broken providers written to status.json: ${deadProviders.join(", ")}`);
    }
  }

  return payload;
}

if (require.main === module) {
  runHealthCheck(parseArgs(process.argv.slice(2))).catch((err) => {
    console.error("Health check failed:", err);
    process.exit(1);
  });
}

module.exports = {
  runHealthCheck,
  checkSingleProvider,
  classifyProviderResult,
  extractCandidateDomains,
};

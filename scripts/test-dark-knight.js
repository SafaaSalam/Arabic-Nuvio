#!/usr/bin/env node
"use strict";

/**
 * Live playback verification test for:
 *   The Dark Knight (2008) — TMDB: 155, IMDb: tt0468569
 *
 * Usage:
 *   node scripts/test-dark-knight.js
 */

const path = require("path");
const provider = require(path.resolve(__dirname, "..", "providers", "arabic-nuvio.js"));

const MOVIE = {
  title: "The Dark Knight",
  year: 2008,
  tmdbId: "155",
  imdbId: "tt0468569",
  mediaType: "movie",
};

const PROBE_TIMEOUT_MS = 10000;
const CONCURRENCY = 6;

async function probeStream(stream) {
  const start = Date.now();
  const url = String(stream.url || "");
  const isHls = stream.type === "hls" || /\.m3u8(?:[?#]|$)/i.test(url);
  const headers = Object.assign(
    {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    },
    stream.headers || {}
  );
  if (!isHls) {
    headers.Range = "bytes=0-1023";
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: "GET",
      headers,
      redirect: "follow",
      signal: controller.signal,
    });
    const status = res.status;
    const contentType = String(res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();

    if (status < 200 || status >= 300) {
      return {
        ok: false,
        status,
        contentType,
        latencyMs: Date.now() - start,
        reason: `HTTP ${status}`,
      };
    }

    if (isHls) {
      const body = await res.text();
      const validM3u8 = body.includes("#EXTM3U");
      return {
        ok: validM3u8,
        status,
        contentType,
        latencyMs: Date.now() - start,
        reason: validM3u8 ? "Valid #EXTM3U playlist" : `Not a valid HLS playlist (${contentType || "unknown"})`,
      };
    }

    const buf = Buffer.from(await res.arrayBuffer());
    const looksHtml =
      contentType.includes("text/html") ||
      buf.slice(0, 64).toString("utf8").trim().toLowerCase().startsWith("<!doctype") ||
      buf.slice(0, 64).toString("utf8").trim().toLowerCase().startsWith("<html");

    if (looksHtml) {
      return {
        ok: false,
        status,
        contentType,
        latencyMs: Date.now() - start,
        reason: "Returned HTML page instead of video",
      };
    }

    const ok = buf.length > 0;
    return {
      ok,
      status,
      contentType: contentType || "binary",
      latencyMs: Date.now() - start,
      reason: ok ? `Playable (${buf.length}B sample)` : "Empty response body",
    };
  } catch (err) {
    const isAbort = err && (err.name === "AbortError" || /abort/i.test(String(err.message)));
    return {
      ok: false,
      status: 0,
      contentType: "",
      latencyMs: Date.now() - start,
      reason: isAbort ? `Timeout (${PROBE_TIMEOUT_MS}ms)` : String(err && err.message ? err.message : err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function runPool(items, limit, workerFn) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await workerFn(items[idx], idx);
    }
  }
  const workers = [];
  for (let i = 0; i < Math.min(limit, items.length); i++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

function sourceBucket(stream) {
  const name = String(stream.name || stream.title || "Unknown").trim();
  const cleaned = name.replace(/\s+\d{3,4}p.*$/i, "").replace(/\s+Auto.*$/i, "").replace(/\s+HD.*$/i, "").trim();
  return cleaned || name;
}

async function main() {
  console.log(`Testing ${MOVIE.title} (${MOVIE.year}) [TMDB: ${MOVIE.tmdbId}, IMDb: ${MOVIE.imdbId}]`);
  const t0 = Date.now();
  const streams = await provider.getStreams(MOVIE.tmdbId, MOVIE.mediaType);
  const fetchMs = Date.now() - t0;

  console.log(`\nReturned ${streams.length} playback link(s) in ${fetchMs} ms.\n`);
  if (streams.length === 0) {
    process.exit(1);
  }

  const probes = await runPool(streams, CONCURRENCY, (s) => probeStream(s));

  let working = 0;
  let broken = 0;
  const bySource = {};

  for (let i = 0; i < streams.length; i++) {
    const s = streams[i];
    const p = probes[i];
    if (p.ok) working++;
    else broken++;

    const src = sourceBucket(s);
    if (!bySource[src]) bySource[src] = { total: 0, working: 0, broken: 0 };
    bySource[src].total++;
    if (p.ok) bySource[src].working++;
    else bySource[src].broken++;
  }

  console.log("=== SUMMARY BY SOURCE ===");
  for (const [src, stats] of Object.entries(bySource)) {
    console.log(`- ${src}: ${stats.working}/${stats.total} working (${stats.broken} failed)`);
  }

  console.log("\n=== DETAILED LINK REPORT ===");
  for (let i = 0; i < streams.length; i++) {
    const s = streams[i];
    const p = probes[i];
    const tag = p.ok ? "PASS" : "FAIL";
    const subs = Array.isArray(s.subtitles) ? s.subtitles.length : 0;
    console.log(
      `${i + 1}. [${tag}] ${s.name} | ${s.quality} | ${s.type} | subs=${subs} | HTTP ${p.status} | ${p.latencyMs}ms | ${p.reason}`
    );
    console.log(`   URL: ${s.url}`);
  }

  console.log(`\nTOTAL: ${streams.length} returned | ${working} working | ${broken} not working`);
  process.exit(working > 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});

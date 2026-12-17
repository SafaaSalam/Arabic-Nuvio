#!/usr/bin/env node
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { parseAflaam, buildSources } = require("./scrape-extra-catalogs.js");
const embeds = require("./lib/embeds.js");

const ROOT_DIR = path.resolve(__dirname, "..");
const PROVIDERS_DIR = path.join(ROOT_DIR, "providers");

// 1. Validate unified Arabic Nuvio manifest/plugins and that all provider files load cleanly
{
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "manifest.json"), "utf8"));
  const plugins = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "plugins.json"), "utf8"));
  assert.strictEqual(manifest.scrapers.length, 1, "manifest.json must list 1 unified Arabic Nuvio scraper");
  assert.strictEqual(manifest.scrapers[0].id, "arabic-nuvio");
  assert.strictEqual(manifest.scrapers[0].filename, "providers/arabic-nuvio.js");
  assert.strictEqual(plugins.length, 1, "plugins.json must list 1 unified Arabic Nuvio plugin");

  const providerFiles = fs.readdirSync(PROVIDERS_DIR).filter((f) => f.endsWith(".js"));
  assert(providerFiles.length >= 49, `Expected at least 49 provider JS files, got ${providerFiles.length}`);
  for (const file of providerFiles) {
    const fullPath = path.join(PROVIDERS_DIR, file);
    const mod = require(fullPath);
    assert.strictEqual(typeof mod.getStreams, "function", `${file} must export getStreams`);
    assert.strictEqual(typeof mod.onSettings, "function", `${file} must export onSettings`);
    const settings = mod.onSettings();
    assert(Array.isArray(settings) && settings.length > 0, `${file} onSettings() must return settings array`);
  }
}

// 2. Validate embeds.embedsIn filters lazy-load images/scripts and decodes loadIframe + reversed-b64 + ?url=b64
{
  const b64Target = Buffer.from("https://1vid.xyz/embed-test123.html").toString("base64");
  const revTarget = ("SALT99" + Buffer.from("https://vidmoly.org/embed-abc999.html").toString("base64")).split("").reverse().join("") + "&token";
  const html = `
    <img data-src="https://site.example/wp-content/uploads/2026/12/poster.webp">
    <script data-src="https://cdn.jsdelivr.net/npm/hls.js"></script>
    <li onclick="loadIframe(this, 'https://site.example/watch/?url=${encodeURIComponent(b64Target)}')">S1</li>
    <li data-link="${revTarget}">S2</li>
  `;
  const found = embeds.embedsIn(html, "https://site.example/movie-1/");
  assert.deepStrictEqual(found, [
    "https://1vid.xyz/embed-test123.html",
    "https://vidmoly.org/embed-abc999.html"
  ]);
}

// 3. Validate parseAflaam extracts real posters and skips placeholders
{
  const html = `
    <div class="entry-box">
      <a href="https://aflaam.com/movie/3084/true-lies" class="box">
        <picture><img src="https://images.aflaam.com/placeholder.png" data-src="https://images.aflaam.com/thumb/212x300/uploads/YThEf.jpeg" alt="True Lies"></picture>
      </a>
      <h3 class="entry-title"><a href="https://aflaam.com/movie/3084/true-lies">True Lies</a></h3>
    </div>`;
  const items = parseAflaam(html, "https://aflaam.com", {
    prefix: "aflaam",
    type: "movie",
    arTitle: "أفلام - أحدث الأفلام",
    logo: "https://logo.png"
  });
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].id, "aflaam_movie__3084__true-lies");
  assert.strictEqual(items[0].poster, "https://images.aflaam.com/thumb/212x300/uploads/YThEf.jpeg");
}

// 4. Validate active catalog sources have valid fetchPage functions and auto-update workflow is present
{
  const sources = buildSources();
  assert(sources.length >= 40, `Expected at least 40 active catalog sources, got ${sources.length}`);
  for (const s of sources) {
    assert.strictEqual(typeof s.fetchPage, "function", `${s.id} must have fetchPage`);
  }
  const wf = fs.readFileSync(path.join(ROOT_DIR, ".github", "workflows", "auto-update.yml"), "utf8");
  assert(wf.includes('cron: "*/15 * * * *"'), "auto-update.yml must schedule 15-minute automatic updates");
  assert(wf.includes("sync-from-source.js"), "auto-update.yml must run sync-from-source.js");
}

// 5. Validate generated provider multi-quality HLS expansion + Qesen ?post= + /watch/ sub-page + placeholder exclusion
(async () => {
  const origFetch = globalThis.fetch;
  try {
    const qesenPayload = Buffer.from(JSON.stringify({ servers: [{ name: "arab hd", id: "xyz777" }] })).toString("base64");
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u === "https://krmzi.org" || u === "https://krmzi.org/") {
        return { ok: true, status: 200, url: u, text: async () => "ok" };
      }
      if (u === "https://krmzi.org/episode/test-ep-1") {
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => `<a href="https://qesen.net/play/?post=${encodeURIComponent(qesenPayload)}">Watch</a><video src="https://aflaam.com/uploads/v.mp4"></video>`
        };
      }
      if (u === "https://arabhd.onl/embed-xyz777.html") {
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => `file: "https://cdn.example.com/hls/master.m3u8"`
        };
      }
      if (u === "https://cdn.example.com/hls/master.m3u8") {
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => [
            "#EXTM3U",
            "#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1920x1080",
            "1080/index.m3u8",
            "#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=1280x720",
            "720/index.m3u8",
            "#EXT-X-STREAM-INF:BANDWIDTH=550000,RESOLUTION=854x480",
            "480/index.m3u8"
          ].join("\n")
        };
      }
      return { ok: false, status: 404, url: u, text: async () => "" };
    };

    const krmzy = require("../providers/krmzy.js");
    const streams = await krmzy.getStreams("krmzy_episode__test-ep-1", "tv", 1, 1);
    assert(!streams.some((s) => s.url.includes("uploads/v.mp4")), "Must reject placeholder v.mp4");
    assert.deepStrictEqual(streams.map((s) => s.quality), ["1080p", "720p", "480p", "Auto"]);
    console.log("✅ all-providers playback & quality tests passed");
  } finally {
    globalThis.fetch = origFetch;
  }
})();

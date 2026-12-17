#!/usr/bin/env node
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { parseRamoflix, buildSources } = require("./scrape-extra-catalogs.js");

// 1. Test parseRamoflix on ramoflix.org card HTML
{
  const html = `
    <div id="post-18735" class="item post-18735 post">
      <div class="poster">
        <a href="https://ramoflix.org/the-12-dates-of-christmas/">
          <img class="lazyload" src="data:image/webp;base64,UklGRiQ=" data-src="https://ramoflix.org/wp-content/uploads/2026/12/18735-poster.jpg" alt="The 12 Dates of Christmas" />
        </a>
      </div>
      <div class="meta"><div></div><a href="https://ramoflix.org/the-12-dates-of-christmas/">The 12 Dates of Christmas</a></div>
    </div>`;
  const items = parseRamoflix(html, "https://ramoflix.org", {
    prefix: "ramoflix",
    type: "movie",
    arTitle: "رامو فليكس - أحدث الأفلام",
    logo: "https://logo.png"
  });
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].id, "ramoflix_the-12-dates-of-christmas");
  assert.strictEqual(items[0].name, "The 12 Dates of Christmas");
  assert.strictEqual(items[0].poster, "https://ramoflix.org/wp-content/uploads/2026/12/18735-poster.jpg");
}

// 2. Verify sources, manifest.json, and plugins.json registration
{
  const sources = buildSources().filter((s) => s.providerKey === "ramoflix");
  assert(sources.some((s) => s.id === "ramoflix_movies" && s.type === "movie"));
  assert(sources.some((s) => s.id === "ramoflix_series" && s.type === "series"));

  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.json"), "utf8"));
  assert(manifest.scrapers.some((p) => p.id === "arabic-nuvio" && p.filename === "providers/arabic-nuvio.js"));
  assert(fs.existsSync(path.join(__dirname, "..", "providers", "ramoflix.js")));

  const plugins = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "plugins.json"), "utf8"));
  assert(plugins.some((p) => p.id === "arabic-nuvio"));
}

// 3. Test providers/ramoflix.js stream extraction with mocked fetch
(async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.SCRAPER_SETTINGS = { domain: "https://ramoflix.org" };
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u === "https://ramoflix.org/the-12-dates-of-christmas/") {
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => `<script>var Servers = {"embedru":"https://embed.example.com/movie/123"};</script>`
        };
      }
      if (u === "https://embed.example.com/movie/123") {
        return {
          ok: true,
          status: 200,
          url: u,
          text: async () => `{"file":"https://cdn.example.com/1080/master.m3u8"}`
        };
      }
      return { ok: false, status: 404, url: u, text: async () => "" };
    };

    const ramo = require("../providers/ramoflix.js");
    const streams = await ramo.getStreams("ramoflix_the-12-dates-of-christmas", "movie");
    assert.strictEqual(streams.length, 1);
    assert.strictEqual(streams[0].url, "https://cdn.example.com/1080/master.m3u8");
    assert.strictEqual(streams[0].type, "hls");
    console.log("✅ ramoflix unit tests passed");
  } finally {
    globalThis.fetch = origFetch;
    delete globalThis.SCRAPER_SETTINGS;
  }
})();

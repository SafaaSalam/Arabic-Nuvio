# Arabic Nuvio — Providers, Catalog Addon & Collections

<p align="center">
  <img src="assets/icons/Arabic-Nuvio.png" alt="Arabic Nuvio Logo" width="180" />
</p>

Official **Arabic Streaming Providers**, **IMDb-Linked Catalog Addon**, and **Collections** for **[Nuvio](https://nuvio.tv)** (`NuvioTV` & `NuvioMobile`).

The architecture separates **content discovery** (Catalog Add-on with standardized `tt...` IMDb IDs, Cinemeta metadata/posters, and full multi-page `addon/search-index.json`) from **stream playback** (a **single unified `Arabic Nuvio` JS Stream Provider** that searches all 48+ sources in parallel and groups every verified playback link under one clean `Arabic Nuvio` tab).

<a href="https://t.me/Arabic_Nuvio" target="_blank" rel="noopener noreferrer">
  <img src="https://cdn.simpleicons.org/telegram" width="24" height="24" alt="Telegram" align="absmiddle" />
  Join us on Telegram
</a>
<br /><br />
---

## 🔗 Quick Setup Links for Nuvio

Copy and paste these URLs directly into the **Nuvio** app. One paste per section — no other configuration is needed, and every source already tries its backup domains automatically.

### 1. Streaming Provider (Unified Single-Group `Arabic Nuvio` Plugin)
Groups all direct multi-quality MP4 and HLS streams (`240p` up to `4K 2160p`) with Arabic and English subtitles under **one single `Arabic Nuvio` tab** — searching **Shabakaty Cinemana**, **CEE**, **VixSrc**, **EgyBeest**, **Akwam**, **MySeed**, **3isk**, **RamoFlix**, **FaselHD**, **MyCima**, **Shahid4U**, and **40+ synced Arabic catalogs** simultaneously.

- **In Nuvio:** Go to **Settings → Plugins → Add Repository**
- **Repository URL:**
```text
https://raw.githubusercontent.com/SafaaSalam/Arabic-Nuvio/main/manifest.json
```

---

### 2. Catalog & Metadata Addon (Live Search + IMDb-Linked)
Adds **45+ catalogs** + **live Arabic/English Search** and **fresh on-demand streams** to your Nuvio home screen with standardized **IMDb IDs (`tt...`)**, high-resolution Cinemeta posters/backdrops, and `imdbId:season:episode` matching:
- **Live Search:** Instant Arabic & English search across all synced Movies & Series catalogs.
- **6 Global Discovery Rows:** *Latest Additions (All Sources)*, *Trending Now / Popular Today*, *Latest Movies*, *Latest Series*, *New Episodes Today / Recently Updated*, and *Top 10 This Week*.
- **Per-Source Rows:** Dedicated *Latest Movies* and *Latest Series* rows for integrated sources (**Cee** and **Cinemana** are hidden from the home page and kept strictly as playback providers in the Stream Plugin).

- **In Nuvio:** Go to **Addons → Add Addon**
- **Primary Live Addon URL (Recommended — Cloudflare Workers):**
```text
https://arabic-nuvio-addon.arabic-nuvio.workers.dev/manifest.json
```
- *Static GitHub fallback (without live search):* `https://raw.githubusercontent.com/SafaaSalam/Arabic-Nuvio/data/addon/manifest.json`

---

### 3. Curated Collections (English Titles)
Imports pre-configured, priority-sequenced collections and folders with official posters and backdrops.

- **In Nuvio:** Go to **Collections → Import → From URL**
- **Collections URL:**
```text
https://raw.githubusercontent.com/SafaaSalam/Arabic-Nuvio/data/nuvio-collections.json
```

---

### 4. External Repository Bridge (Optional for NuvioTV)
For **NuvioTV** external plugin support:

```text
https://raw.githubusercontent.com/SafaaSalam/Arabic-Nuvio/main/repo.json
```

---

### 5. Single Provider (Optional — install one provider only)
Each provider is one self-contained JS file; add just the one you want from **Settings → Plugins → Add Provider**, e.g. Akwam:

```text
https://raw.githubusercontent.com/SafaaSalam/Arabic-Nuvio/main/providers/akwam.js
```

> **Already installed an older copy?** Re-add the repository URL above (or press *Update* on the plugin) so the fixed provider files replace the cached ones.

---

### 6. Self-Hosting the Cloudflare Worker (Optional)
To deploy your own free copy of [worker/index.js](worker/index.js) on Cloudflare's free tier (`100,000` requests/day):

```bash
npx wrangler login
npx wrangler deploy
```

---

## 🩹 Resilience, Speed & Recent Fixes

- **Unified Single-Group `Arabic Nuvio` Stream Aggregator (`providers/arabic-nuvio.js`).** Zero-waterfall parallel search across Shabakaty Cinemana, CEE, VixSrc, 13+ direct Arabic web scrapers, and the Live Cloudflare Worker — grouping every verified stream into one clean `Arabic Nuvio` pill with strict title + release-year validation and 100% QuickJS `1.0.5` compatibility (zero `new URL()` dependency).
- **Single-subrequest full-archive search (`addon/search-index.json`).** The sync pipeline indexes all pages of every catalog into one compact `addon/search-index.json`, cutting Worker search from 35+ subrequests down to 1 cached fetch (staying well below Cloudflare's 50-subrequest limit) and making backfilled older titles searchable.
- **Complete series episode lists.** Detects truncated homepage "latest episode" lists (e.g. only `[E11, E12]`) via `hasIncompleteEpisodes()` and automatically re-scrapes the episode/parent series page across pagination so every episode (`E1..EN`) appears.
- **Direct source resolution & Edge stream caching.** The Cloudflare Worker resolves `egybeest_*`, `cinebymom_*`, `cine_*`, and `cee_*` directly without waiting on redundant lookups, prioritizes the opened source first, filters broken HTML/404 links with fast `1.1s` live probes, and caches live `/stream/` responses at the Cloudflare Edge for 5 minutes.
- **Edge-cached poster proxy (`/img?u=...`) for EgyBeest.** Fixes missing EgyBeest posters caused by Cloudflare `403` blocks on Android/OkHttp image loaders by proxying `egybeest.*` poster URLs through the Worker with browser headers, 7-day edge caching, and automatic `images.metahub.space` / `wsrv.nl` fallbacks.
- **Arabic `Referer` headers no longer break playback.** Every URL sent as an HTTP header (and every header handed to the player) is percent-encoded, which fixes the Nuvio error `Unexpected char 0x627` that stopped many episodes — most visibly on **Akwam** (Issue #4), and the same pattern in 3isk, AlooyTv, CEE, Cinemana, FlixMomo and the generated providers.
- **Backup domains per provider.** Each provider carries a `FALLBACK_URLS` list: it probes the primary domain and backups in parallel, keeps the first live one for the session, and rebuilds captured episode links on whichever domain is currently answering. `FALLBACK_DOMAINS` in `scripts/generate-all-providers.js` is the single place to add a new domain.
- **Search-path fallbacks.** If a site's own search URL changes (`/?s=` → `/search.php?keywords=` → `/search/{q}`), providers try the common CMS paths in parallel instead of returning nothing.
- **Rotating subdomains are treated as the same site** (`w.fasel-hd.net` ≡ `fasel-hd.net`), so search results on a redirected host are no longer discarded.
- **Verified live domains (2026-12).** `egybeest.com`, `cineby.mom`, `ramoflix.org`, `akwam.ss`, `akwam.live`, `fasel-hd.net`, `mycima.tours`, `shahied-4u.net`, `5tv.rest`, `3iskk.xyz`, `krmzy.cam`, `egibest.be`. Blocked/geo-fenced: `cinemana.shabakaty.cc` (Iraq only), `cee.buzz`, EgyDead and several anime sites (Cloudflare).

---

## 🏆 Priority-Sequenced Providers (`48` Providers)

### Top 5 Priority Providers
| Priority | Provider | ID | Supported Types | Quality / Features |
| :---: | :--- | :--- | :--- | :--- |
| **1** | **Shabakaty Cinemana (🇮🇶)** | `cinemana` | Movies, TV Series, Anime | Up to `4K (2160p)` MP4 + Arabic/English Subtitles |
| **2** | **CEE (🇮🇶)** | `cee` | Movies, TV Series, Anime | Direct Multi-Quality MP4 + Arabic/English Subtitles |
| **3** | **3isk \| قصة عشق** | `3isk` | Turkish TV Series & Movies | Direct HLS `.m3u8` & Multi-Server Embeds |
| **4** | **AlooyTv** | `alooytv` | Gulf, Arabic & Turkish Series | Direct `1080p`/`720p` MP4 Streams |
| **5** | **Akwam \| أكوام** | `akwam` | Movies, TV Series, Shows | Direct Multi-Quality MP4 (`1080p` / `720p` / `480p`) |

### Arabic Movies, Series & Drama Providers (`6–24`)
| # | Provider | ID | Category |
| :---: | :--- | :--- | :--- |
| 6 | **FaselHD \| فاصل إعلاني** | `faselhd` | Movies, TV Series, Asian Drama & Anime |
| 7 | **MyCima \| ماي سيما** | `mycima` | Movies & TV Series |
| 8 | **Shahid4U \| شاهد فور يو** | `shahid4u` | Movies & TV Series |
| 9 | **TopCinema \| توب سينما** | `topcinema` | Movies & TV Series |
| 10 | **EgyDead \| ايجي ديد** | `egydead` | Movies & TV Series |
| 11 | **EgyWatch** | `egy` | Movies, TV Series, Anime & Live |
| 12 | **TukTukcima \| توك توك سيما** | `tuktukcima` | Movies & TV Series |
| 13 | **CimaClub \| سيما كلوب** | `cimaclub` | Movies & TV Series |
| 14 | **CimaTN \| سيما تونس** | `cimatn` | Movies & TV Series |
| 15 | **LodyNet \| لودي نت** | `lodynet` | Turkish, Indian & Asian Series |
| 16 | **Krmzy \| قرمزي** | `krmzy` | Turkish Series |
| 17 | **Eseek \| عشق 2** | `eseek` | Turkish Series |
| 18 | **Asia2TV \| آسيا تو تي في** | `aia2tv` | Korean, Japanese & Chinese Drama |
| 19 | **5TV** | `5tv` | Movies & TV Series |
| 20 | **Aflaam \| أفلام** | `aflaam` | Arabic Movies & Series |
| 21 | **OscarTV \| أوسكار تي في** | `oscartv` | Arabic & Turkish Series |
| 22 | **Viu MENA** | `viu` | Arabic, Turkish & Asian Series |
| 23 | **ShahidWBas \| شاهد وبس** | `shahidwbas` | Arabic & Ramadan Series |
| 24 | **TuniFlix** | `tuniflix` | Movies & TV Series |

### Arabic Anime & Cartoon Providers (`25–31`)
| # | Provider | ID | Category |
| :---: | :--- | :--- | :--- |
| 25 | **Anime3rb \| أنمي عرب** | `anim3rb` | Subtitled Anime Series & Movies |
| 26 | **Anime4Up \| أنمي فور أب** | `anime4up` | Subtitled Anime Series & Movies |
| 27 | **Animerco \| أنميركو** | `animerco` | Anime Series & Movies |
| 28 | **AnimeWitcher \| أنمي ويتشر** | `animewitcher` | Anime Series & Movies |
| 29 | **WitAnime \| ويت أنمي** | `witanime` | Anime Series & Movies |
| 30 | **Anime Phoenix \| أنمي فينيكس** | `anime-phoenix` | Anime Series & Movies |
| 31 | **DimaToon \| ديما تون** | `dima-toon` | Arabic Cartoons |

### Live TV, Sports & Video Providers (`32–33`)
| # | Provider | ID | Category |
| :---: | :--- | :--- | :--- |
| 32 | **FullMatchShows** | `replaymatch` | Full Football Match Replays & Shows |
| 33 | **YouTube Arabic** | `youtube` | YouTube Streams & Channels |

### Hindi, English & Arabic Cinema Hub Providers (`34–48`)
| Provider | ID | Category |
| :--- | :--- | :--- |
| **VegaMovies** | `vegamovies` | Hindi & English Movies & Series |
| **Bollyflix** | `bollyflix` | Bollywood & Hollywood Movies & Series |
| **MoviesDrive** | `moviesdrive` | High Quality Movies & TV Shows |
| **CVN-AflamStream** | `aflamstream` | Translated Movies |
| **CVN-EGYBET** | `egybet` | Movies & Series |
| **CVN-TukCima** | `tukcima` | Movies & Series |
| **CVN-FaselHD** | `faselhd2` | Alternative FaselHD Source |
| **CVN-EgyDead CA** | `egydeadca` | Alternative EgyDead Domain |
| **CVN-QDrama** | `qdrama` | Drama Series |
| **CVN-MySeed** | `myseed` | Movies & Series |
| **CVN-Starzplay** | `starzplay` | Movies & Series |
| **CVN-FlixMomo** | `flixmomo` | Movies & Series |
| **RamoFlix** | `ramoflix` | Movies & TV Shows |
| **Cineby.mom** | `cinebymom` | Movies & TV Shows |
| **EgyBeest \| ايجي بيست** | `egybeest` | Arabic & Foreign Movies & Series |

---

## 🗂️ Curated Collections (`nuvio-collections.json`)

20 prioritized collections (30 folders) pinned with **Latest — All Sources** (Global Discovery Rows: *Latest Additions*, *Trending Now*, *Latest Movies*, *Latest Series*, *New Episodes Today*, and *Top 10 This Week*), followed by per-source *Latest Movies* / *Latest Series* collections. (**Cinemana** and **CEE** are omitted from home catalogs/collections and operate as stream-only providers.)

---

## 🛠️ Development & Auto-Sync

Catalogs and collections are synchronized automatically **every 15 minutes** via GitHub Actions ([`.github/workflows/auto-update.yml`](.github/workflows/auto-update.yml)). GitHub may delay scheduled runs by a few minutes under load.

**How a sync works**

- Every source row keeps its full history in `data/store/<row>.json`, ordered **newest → oldest**. Each run re-reads the first pages of the source (new releases go to the top) and back-fills a few older pages (resuming where it stopped) until the whole back-catalog is loaded. Items are never dropped when a source's front page moves on.
- Rows are published in pages of 100 (`addon/catalog/<type>/<row>.json`, then `addon/catalog/<type>/<row>/skip=100.json`, …), so Nuvio keeps loading older posters as you scroll — there is no item limit.
- Duplicates are removed inside every row by id, IMDb id and normalised title (episode/“مترجم”/“مسلسل” decorations are ignored). The two **Latest — All Sources** rows mix the newest items of every source and are de-duplicated across sources.
- Files are only rewritten when their content changes, so a quiet 15 minutes produces no commit.
- `data/health.json` lists every row with its item count, whether the source was reachable on the last run, and the date it last succeeded. A source that is down simply keeps its last good data.
- **Sources that block GitHub's servers** (shown with `reachable: false` in `data/health.json`; currently Cinemana, CEE and several anime/Cloudflare sites) only update when the sync runs from a normal home connection. Install a [self-hosted runner](https://docs.github.com/actions/hosting-your-own-runners) on a PC that stays on, then set the repository variable `SYNC_RUNNER` to `self-hosted` — the same workflow then runs there every 15 minutes.
- Cinemana only answers from Iraqi (Earthlink) networks. On GitHub it keeps using its captured data; run `npm run sync` from an Iraqi connection and push to refresh it live.

To run or test locally (requires Node.js 18+):

```bash
# Sync latest catalogs, metadata, and collections (and mirror to GitHub directory)
npm run sync

# Run automated verification and stream tests
npm test

# Offline unit tests (merge, de-duplication, paging) and structural check of the generated catalogs
npm run test:store
npm run verify

# Episode-list extraction, provider stream-lookup, and Cloudflare Worker tests
node scripts/test-episodes.js && node scripts/test-episode-streams.js && node scripts/test-worker.js

# Start local CORS development server (http://localhost:3000)
npm run serve
```

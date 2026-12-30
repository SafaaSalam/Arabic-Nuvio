#!/usr/bin/env node
/**
 * Generates all 36 remaining Nuvio JS providers in providers/*.js
 * (preserving hand-crafted cinemana.js, cee.js, 3isk.js, alooytv.js, akwam.js)
 * and writes sequenced manifest.json and plugins.json.
 */

const fs = require("fs");
const path = require("path");

const ROOT_DIR = path.resolve(__dirname, "..");
const PROVIDERS_DIR = path.join(ROOT_DIR, "providers");
const REPO_SLUG = process.env.NUVIO_REPO_SLUG || process.env.GITHUB_REPOSITORY || "SafaaSalam/Arabic-Nuvio";
const RAW_BASE = process.env.NUVIO_RAW_BASE || `https://raw.githubusercontent.com/${REPO_SLUG}/main`;

// Live fallback domains per provider (checked 2026-12): the primary domain is tried first,
// then these, so a renamed or blocked subdomain no longer kills a provider.
const FALLBACK_DOMAINS = {
  cinemana: [],
  cee: [],
  "3isk": ["https://3isko.com", "https://eshq.cam", "https://al3sk.online"],
  alooytv: ["https://ar.alooytv18.xyz", "https://af.ilooytv.cc", "https://ah.alooytv18.xyz", "https://fitnur.com/alooytv", "https://ilooytv.ink"],
  akwam: ["https://akwam.ss", "https://akwam.live"],
  faselhd: ["https://web11118x.faselhdx.life", "https://fasel-hd.net", "https://w.fasel-hd.net", "https://www.fasel-hd.co"],
  mycima: ["https://mycima.recipes", "https://wecima.delivery", "https://mycima.tours", "https://mycima.living"],
  shahid4u: ["https://shahied-4u.net", "https://sshahed4u.net"],
  topcinema: ["https://web8.topcinema.cam", "https://topcinemaa.here"],
  // no-op fallbacks removed for deleted dead providers
  egydead: ["https://egydead.live", "https://egydead.ca"],
  egy: ["https://egibest.be"],
  cimaclub: ["https://cimacub.com"],

  cimatn: [],
  lodynet: [],
  krmzy: ["https://krmzy.cam"],
  eseek: [],
  aia2tv: [],
  "5tv": ["https://5tv.rest", "https://5tv.asia"],
  aflaam: [],
  oscartv: [],
  viu: [],
  shahidwbas: [],
  tuniflix: [],
  // deleted dead providers removed

  anim3rb: [],
  anime4up: ["https://w1.anime4up.rest", "https://4k.qqv2tio.shop", "https://4f.pnsd77v.shop"],
  animerco: ["https://gat.animerco.org", "https://eva.animerco.org"],
  animewitcher: [],
  witanime: [],
  "anime-phoenix": [],

  "dima-toon": [],
  replaymatch: [],
  youtube: [],

  bollyflix: ["https://new1.bollyflix.tours"],
  moviesdrive: ["https://new5.moviesdrive.cyou"],

  aflamstream: [],

  egybet: ["https://egibest.info", "https://egybest.be"],
  tukcima: [],
  faselhd2: ["https://www.fasel-hd.co", "https://fasel-hd.net"],
  egydeadca: ["https://egydead.ca"],
  qdrama: ["https://w3.q-drama.com", "https://hd.q-drama.com"],
  myseed: [],

  flixmomo: ["https://flixmomo.digital"],
};

const PROVIDERS_CATALOG = [
  // === TOP 5 PRIORITY ===
  {
    id: "cinemana",
    name: "Shabakaty Cinemana (🇮🇶)",
    description: "Shabakaty Cinemana — Movies, Series, Ramadan & Anime with multi-quality streams and Arabic subtitles",
    version: "1.4.0",
    mainUrl: "https://cinemana.shabakaty.cc",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTZlAGH56cEnNEL93W3QqZWpUe8XR8i90olTA&s",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries", "Anime"],
    preserveFile: true,
  },
  {
    id: "cee",
    name: "CEE (🇮🇶)",
    description: "CEE Buzz Iraq — Latest Movies, Series, Trending & Top Rated with multi-quality MP4 streams and Arabic subtitles",
    version: "1.2.0",
    mainUrl: "https://cee.buzz",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSNEnHalnMz2EfG48BZUI6iC86seq09uafFngG8gz1OWQ&s=10",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    preserveFile: true,
  },
  {
    id: "3isk",
    name: "3isk | قصة عشق",
    description: "Qesat 3eshq (3isk) — Turkish Series & Movies with Arabic Subtitles and Dubbing",
    version: "1.2.0",
    mainUrl: "https://3iskk.xyz",
    logo: "https://3esk.onl/wp-content/uploads/2021/01/3isk-logo.png",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    preserveFile: true,
  },
  {
    id: "alooytv",
    name: "AlooyTv",
    description: "AlooyTv — Gulf, Arabic, Turkish & Persian Series and Ramadan Shows",
    version: "1.2.0",
    mainUrl: "https://ilooytv.ink/",
    logo: "https://fitnur.com/uploads/avatars/c5ae8dadf88bcea9549657ec451a1563.jpg",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    preserveFile: true,
  },
  {
    id: "akwam",
    name: "Akwam | أكوام",
    description: "Akwam — Arabic & Foreign Movies, Series, Ramadan & TV Shows in 1080p/720p/480p",
    version: "1.3.0",
    mainUrl: "https://akwam.ss",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQ2vuGLv4zY3XpoN2jza2unCQ95xFfypfe-h3k3xteMbGxl7taw-ziXyNg&s=10",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    preserveFile: true,
  },

  // === MOVIES, SERIES & DRAMA PROVIDERS ===
  {
    id: "faselhd",
    name: "FaselHD | فاصل إعلاني",
    description: "FaselHD — Movies, Series, Asian Drama & Anime with HLS streams",
    version: "1.3.0",
    mainUrl: "https://fasel-hd.net",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQ03aoQBNDy_Hkm5MUGGvluPvK7To7BdGiSnzQn7WJ3fQ&s=10",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries", "Anime", "AsianDrama"],
    searchPath: "/?s={query}",
  },
  {
    id: "mycima",
    name: "MyCima | ماي سيما",
    description: "MyCima — Arabic & Foreign Movies and Series",
    version: "1.1.0",
    mainUrl: "https://mycima.business",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTxoF3lscri32oVf0iQlhbjFEoUn2xg3OmQIx4wYdDmqw&s",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries", "Anime"],
    searchPath: "POST:/filtering/|keywords={query}",
  },
  {
    id: "shahid4u",
    name: "Shahid4u | شاهد فور يو",
    description: "Shahid4u — Arabic, Turkish & Foreign Movies, Series and Anime",
    version: "1.2.0",
    mainUrl: "https://sheed4u.net",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcS3Ig85ZYdRsjDw--peeI2RsBqOWmvnmvKKsT4UONdPMQ&s=10",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries", "Anime"],
    searchPath: "/search?s={query}",
  },
  {
    id: "topcinema",
    name: "Top Cinema | توب سينما",
    description: "Top Cinema — Latest Movies, Series & Box Office",
    version: "1.1.0",
    mainUrl: "https://topcineema.info",
    logo: "https://web8.topcinema.cam/wp-content/uploads/2023/05/cropped-icon-32x32.png",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries", "Anime"],
    searchPath: "/?s={query}",
  },
  {
    id: "egydead",
    name: "EgyDead | ايجي ديد",
    description: "EgyDead — Movies, Series, Dubbed & Subtitled Shows",
    version: "1.1.0",
    mainUrl: "https://egydead.ca",
    logo: "https://yt3.googleusercontent.com/ytc/AIdro_kgVTM6DJtx3tcS4gkPOOPnwFXKNhsrFyMRigWOlWomuQ=s900-c-k-c0x00ffffff-no-rj",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/?s={query}",
  },
  {
    id: "egy",
    name: "EgyWatch",
    description: "EgyWatch — Movies, Series, Anime & Live Channels",
    version: "1.1.0",
    mainUrl: "https://rn62mwg.com/egywatchapp/public/api",
    logo: "",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries", "Anime", "Live"],
    searchPath: "/search/{query}",
  },
  {
    id: "cimaclub",
    name: "CimaClub | سيما كلوب",
    description: "CimaClub — Arabic, Foreign, Turkish & Asian Movies and Series",
    version: "1.1.0",
    mainUrl: "https://w.cimacub.com",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQX1z-0NYyzyEiFs4q7X9c8SSBR6kJtVl7f7A&s",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/?s={query}",
  },
  {
    id: "cimatn",
    name: "CimaTn | سيما تونس",
    description: "CimaTn — Tunisian, Arabic & Foreign Movies and Series",
    version: "1.1.0",
    mainUrl: "https://www.cimatn.com",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcS-7OxHmLaqTWIj7eJv55zxus1xKVp5ssQPAKYjydt7Lg&s",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/search?q={query}",
  },
  {
    id: "lodynet",
    name: "LodyNet | لودي نت",
    description: "LodyNet — Turkish, Indian, Asian & Arabic Series and Movies",
    version: "1.2.0",
    mainUrl: "https://lodynet.watch",
    logo: "https://lodynet.watch/wp-content/themes/Lodynet2020/Img/Logo.webp",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries", "AsianDrama"],
    searchPath: "/?s={query}",
  },
  {
    id: "krmzy",
    name: "Krmzy | قرمزي",
    description: "Krmzy — Turkish Series with Arabic Subtitles & Dubbing",
    version: "1.1.0",
    mainUrl: "https://krmzi.org",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRwTnAJOvyri3uHzHxjkEdlaBBKs8MAvIuJtFmCoo9u5qYiuFpHZjcl6tDi&s=10",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["TvSeries"],
    searchPath: "/?s={query}",
  },
  {
    id: "eseek",
    name: "Eseek | عشق 2",
    description: "Eseek (Qeseh) — Turkish Series & Movies in HD",
    version: "1.3.0",
    mainUrl: "https://qeseh.net",
    logo: "https://gesseh.net/wp-content/uploads/2024/10/keesatlogo.png",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/?s={query}",
  },
  {
    id: "aia2tv",
    name: "Asia2TV | آسيا تو تي في",
    description: "Asia2TV — Korean, Japanese, Chinese & Thai Asian Drama and Movies",
    version: "1.3.0",
    mainUrl: "https://ww1.asia2tv.pw",
    logo: "https://media.licdn.com/dms/image/v2/C4D0BAQEhyYSi351HRw/company-logo_200_200/company-logo_200_200/0/1630489719119?e=2147483647&v=beta&t=Br69OJ2AwT5vdJHgl-DTvliEqOmp6VQLYwUWcFqG4u4",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries", "AsianDrama"],
    searchPath: "/?s={query}",
  },
  {
    id: "5tv",
    name: "5TV",
    description: "5TV — Movies, TV Series, Asian Drama & Anime",
    version: "1.1.0",
    mainUrl: "https://5tv.rest",
    logo: "",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries", "AsianDrama", "Anime"],
    searchPath: "/search/?q={query}",
  },
  {
    id: "aflaam",
    name: "Aflaam | أفلام",
    description: "Aflaam — Arabic, Foreign & Indian Movies and Series with Direct MP4 Streams",
    version: "1.1.0",
    mainUrl: "https://aflaam.com",
    logo: "https://aflaam.com/style/assets/images/logo.png",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/search?q={query}",
  },
  {
    id: "oscartv",
    name: "Oscar TV",
    description: "Oscar TV — Movies, Series, Anime & Live Channels (360p–1080p)",
    version: "1.1.0",
    mainUrl: "https://ostv-11-11.xyz",
    logo: "",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries", "Anime", "Live"],
    searchPath: "/?s={query}",
  },
  {
    id: "viu",
    name: "Viu MENA",
    description: "Viu — Arabic, Turkish & Korean Series and Movies with Official Subtitles",
    version: "1.1.0",
    mainUrl: "https://www.viu.com",
    logo: "https://img.utdstc.com/icon/a99/c9e/a99c9ee56e731144b335282e9981a54a7584be93fc9644ad7a03b45552307876:200",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries", "AsianDrama"],
    searchPath: "/ott/iq/ar/search?q={query}",
  },
  {
    id: "shahidwbas",
    name: "ShahidWBas | شاهد وبس",
    description: "ShahidWBas — Arabic & Turkish Series and Movies",
    version: "1.1.0",
    mainUrl: "https://w30.shahidwbas.tv",
    logo: "https://cdn.wccftech.com/wp-content/uploads/2018/01/Youtube-music.png",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/search.php?keywords={query}",
  },
  {
    id: "tuniflix",
    name: "TuniFlix",
    description: "TuniFlix — Tunisian, Arabic, Turkish & Foreign Movies and Series",
    version: "1.1.0",
    mainUrl: "https://tuniflix.site",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTe95deIIAAbyR9ArSievPWdM2QwiVG9bbQ6Y1uDIbRBpathzSs45b8uQ4&s=10",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/?s={query}",
  },

  // === ANIME & CARTOON PROVIDERS ===
  {
    id: "anim3rb",
    name: "Anime3rb | أنمي عرب",
    description: "Anime3rb — Subtitled Anime Series, Movies & OVAs",
    version: "1.1.0",
    mainUrl: "https://anime3rb.com",
    logo: "https://images.anime3rb.com/favicon/apple-touch-icon.png",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Anime", "AnimeMovie", "OVA"],
    searchPath: "/search?q={query}",
  },
  {
    id: "anime4up",
    name: "Anime4Up | أنمي فور أب",
    description: "Anime4Up — Arabic Subtitled Anime Series & Movies",
    version: "1.1.0",
    mainUrl: "https://w1.anime4up.rest",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTkVDfHjqUpRyrWJjW8wUHH87BhSO6B9uxI-B80sAy_AQ&s=10",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Anime", "AnimeMovie", "OVA"],
    searchPath: "/?s={query}",
  },
  {
    id: "animerco",
    name: "Animerco | أنميركو",
    description: "Animerco — Featured Anime Series, Episodes & Anime Movies",
    version: "1.3.0",
    mainUrl: "https://eva.animerco.org",
    logo: RAW_BASE + "/assets/icons/animerco.png",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Anime", "AnimeMovie", "OVA"],
    searchPath: "/?s={query}",
  },
  {
    id: "animewitcher",
    name: "AnimeWitcher | أنمي ويتشر",
    description: "AnimeWitcher — Arabic Anime Series & Movies via Algolia Search",
    version: "1.3.0",
    mainUrl: "https://animewitcher.com",
    logo: "",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Anime", "AnimeMovie"],
    searchPath: "/?s={query}",
  },
  {
    id: "witanime",
    name: "WitAnime | ويت أنمي",
    description: "WitAnime — Latest Anime Episodes & Anime Movies with Arabic Subtitles",
    version: "1.1.0",
    mainUrl: "https://witanime.site",
    logo: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQ7AH2oC7LwumXRpHM8_WLpIFvDIfmS67jkjlhsCKpPaZdqcneigzUQX4g&s=10",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Anime", "AnimeMovie"],
    searchPath: "/?search_param=animes&s={query}",
  },
  {
    id: "anime-phoenix",
    name: "Anime Phoenix | أنمي فينيكس",
    description: "Anime Phoenix — Arabic Subtitled Anime Episodes & Movies",
    version: "1.1.0",
    mainUrl: "https://anime-phoenix.com",
    logo: "https://yt3.googleusercontent.com/mBIIR5cqQC4Y-o7HaxbkJfs305X6tbHLSNPk6MRMCDJsH8xP0SfGhK-CBDpSmH95wSff9z99sg=s900-c-k-c0x00ffffff-no-rj",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Anime", "AnimeMovie"],
    searchPath: "/search/?q={query}",
  },
  {
    id: "dima-toon",
    name: "Dima Toon | ديما تون",
    description: "Dima Toon — Dubbed & Subtitled Cartoons and Animated Series",
    version: "1.1.0",
    mainUrl: "https://www.dima-toon.com",
    logo: "https://www.dima-toon.com/wp-content/uploads/2025/10/DimaToonlogo11.png",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Cartoon", "TvSeries", "Movie"],
    searchPath: "/?s={query}",
  },

  // === LIVE TV & SPORTS PROVIDERS ===
  {
    id: "replaymatch",
    name: "FullMatchShows | ReplayMatch",
    description: "FullMatchShows — Full Football Match Replays & Highlights (Premier League, La Liga, UCL)",
    version: "1.2.0",
    mainUrl: "https://fullmatchshows.com",
    logo: "https://fullmatchshows.com/wp-content/uploads/2024/04/LOGOSASO.png",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie"],
    searchPath: "/?s={query}",
  },
  {
    id: "youtube",
    name: "YouTube Arabic",
    description: "YouTube — Live Streams, Movies & Arabic Channels",
    version: "1.2.0",
    mainUrl: "https://www.youtube.com",
    logo: "",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "Live"],
    searchPath: "/results?search_query={query}",
  },
  {
    id: "bollyflix",
    name: "Bollyflix",
    description: "Bollyflix — Bollywood & Hollywood Movies and Series (from the CSX Cloudstream repo)",
    version: "1.0.0",
    mainUrl: "https://bollyflix.church",
    logo: "https://www.google.com/s2/favicons?domain=bollyflix.church&sz=128",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries", "AsianDrama"],
    searchPath: "/search/{query}/page/1/",
  },
  {
    id: "moviesdrive",
    name: "MoviesDrive",
    description: "MoviesDrive — High Quality Movies and TV Shows (from the CSX Cloudstream repo)",
    version: "1.0.0",
    mainUrl: "https://new1.moviesdrive.cyou",
    logo: "https://www.google.com/s2/favicons?domain=moviesdrive.cyou&sz=128",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries", "AsianDrama"],
    searchPath: "/search.php?q={query}",
  },

  // === ARABIC CINEMA HUB PROVIDERS ===
  {
    id: "aflamstream",
    name: "CVN-AflamStream",
    description: "AflamStream — Translated movies",
    version: "1.0.0",
    mainUrl: "https://aflamstream.com",
    logo: "https://www.google.com/s2/favicons?domain=aflamstream.com&sz=128",
    supportedTypes: ["movie"],
    tvTypes: ["Movie"],
    searchPath: "/?s={query}",
  },
  {
    id: "egybet",
    name: "CVN-EGYBET",
    description: "EGYBET — Movies and series",
    version: "1.0.0",
    mainUrl: "https://egybesttv.net",
    logo: "https://www.google.com/s2/favicons?domain=egibest.info&sz=128",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/?s={query}",
  },
  {
    id: "tukcima",
    name: "CVN-TukCima",
    description: "TukCima — Movies and series",
    version: "1.0.0",
    mainUrl: "https://tukcima.com",
    logo: "https://www.google.com/s2/favicons?domain=tukcima.com&sz=128",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/?s={query}",
  },
  {
    id: "faselhd2",
    name: "CVN-FaselHD",
    description: "FaselHD — Alternative FaselHD source",
    version: "1.0.0",
    mainUrl: "https://w.fasel-hd.net",
    logo: "https://www.google.com/s2/favicons?domain=fasel-hd.net&sz=128",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/?s={query}",
  },
  {
    id: "egydeadca",
    name: "CVN-EgyDead CA",
    description: "EgyDead CA — Alternative EgyDead domain",
    version: "1.0.0",
    mainUrl: "https://egydead.ca",
    logo: "https://www.google.com/s2/favicons?domain=egydead.ca&sz=128",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/?s={query}",
  },
  {
    id: "qdrama",
    name: "CVN-QDrama",
    description: "QDrama — Drama series",
    version: "1.0.0",
    mainUrl: "https://w3.q-drama.com",
    logo: "https://www.google.com/s2/favicons?domain=w3.q-drama.com&sz=128",
    supportedTypes: ["tv"],
    tvTypes: ["TvSeries"],
    searchPath: "/search.php?keywords={query}",
  },
  {
    id: "myseed",
    preserveFile: true,
    name: "CVN-MySeed",
    description: "MySeed — Movies and series",
    version: "1.1.0",
    mainUrl: "https://m.myseed.tv",
    logo: "https://www.google.com/s2/favicons?domain=m.myseed.tv&sz=128",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/?s={query}",
  },
  {
    id: "flixmomo",
    preserveFile: true, // hand-edited: resolves VixSrc embed streams directly (see providers/flixmomo.js)
    name: "CVN-FlixMomo",
    description: "FlixMomo — Movies and series",
    version: "1.0.1",
    mainUrl: "https://flixmomo.city",
    logo: "https://www.google.com/s2/favicons?domain=flixmomo.city&sz=128",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/search?q={query}",
  },
  {
    id: "ramoflix",
    preserveFile: true,
    name: "RamoFlix",
    description: "RamoFlix — Unlimited Movies & TV Shows Online",
    version: "1.0.0",
    mainUrl: "https://ramoflix.org",
    logo: "https://www.google.com/s2/favicons?domain=ramoflix.org&sz=128",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/?s={query}",
  },
  {
    id: "cinebymom",
    preserveFile: true,
    name: "Cineby.mom",
    description: "Cineby.mom — Watch Free Movies & TV Shows Online HD",
    version: "1.0.0",
    mainUrl: "https://cineby.mom",
    logo: "https://www.google.com/s2/favicons?domain=cineby.mom&sz=128",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/movies?q={query}",
  },
  {
    id: "egybeest",
    preserveFile: true,
    name: "EgyBeest | ايجي بيست",
    description: "EgyBeest — Arabic & Foreign Movies and Series",
    version: "1.0.0",
    mainUrl: "https://egybeest.com",
    logo: "https://www.google.com/s2/favicons?domain=egybeest.com&sz=128",
    supportedTypes: ["movie", "tv"],
    tvTypes: ["Movie", "TvSeries"],
    searchPath: "/?s={query}",
  },
];

const EPISODE_HELPER = fs.readFileSync(path.join(__dirname, "templates", "episode-helper.js"), "utf8");

// Common CMS search URLs (WordPress, PHP-based Arabic sites). They are only tried after a
// provider's own search path found nothing, so a working site pays no extra cost.
const GENERIC_SEARCH_PATHS = [
  "/?s={query}",
  "/search.php?keywords={query}",
  "/search?q={query}",
  "/search/?q={query}",
  "/search/{query}",
];

// Providers that are APIs or video platforms: probing CMS-style search URLs is pointless there.
const NO_GENERIC_SEARCH = new Set([
  "youtube", "viu", "egy", "tvgarden", "replaymatch",
  "syria-live",
]);

function searchPathsFor(p) {
  const own = p.searchPath || "/?s={query}";
  const list = [own];
  const extras = (p.extraSearchPaths || []).concat(NO_GENERIC_SEARCH.has(p.id) ? [] : GENERIC_SEARCH_PATHS);
  for (const s of extras) {
    if (s.indexOf("{query}") !== -1 && list.indexOf(s) === -1) list.push(s);
  }
  return list;
}

function buildProviderSource(p) {
  const prefix = p.id.replace(/[^a-z0-9]/gi, "") + "_";
  return `/**
 * ${p.name} - Nuvio JS Provider
 * Repository: https://github.com/${REPO_SLUG}
 *
 * Compatible with:
 * - NuvioTV (QuickJS 1.0.5)
 * - NuvioMobile (QuickJS 1.0.15)
 */

var DEFAULT_MAIN_URL = ${JSON.stringify(p.mainUrl)};
var FALLBACK_URLS = ${JSON.stringify(p.fallbackUrls || FALLBACK_DOMAINS[p.id] || [])};
var DOMAIN_CACHE = null;
var DOMAIN_PROBED = false;
var TARGET_INFO_CACHE = {};
var STREAM_CACHE = {};
var HOST_FAIL_COUNTS = {};
var HOST_FAIL_UNTIL = {};
var DEFAULT_TMDB_API_KEY = "8265bd1679663a7ea12ac168da84d2e8";
var PROVIDER_ID = ${JSON.stringify(p.id)};
var PROVIDER_NAME = ${JSON.stringify(p.name)};
var CUSTOM_PREFIX = ${JSON.stringify(prefix)};
var SEARCH_PATH = ${JSON.stringify(p.searchPath || "/?s={query}")};
var SEARCH_PATHS = ${JSON.stringify(searchPathsFor(p))};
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

// Nuvio's HTTP stack rejects headers containing raw non-ASCII or control characters
// (e.g. "Unexpected char 0x645"), so every header value must be ASCII-safe (0x20..0x7E).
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
  return domain.replace(/\\/+$/, "");
}

// QuickJS-compatible fetch timeout wrapper with timer cleanup.
function fetchWithTimeout(url, options, timeoutMs) {
  var ms = timeoutMs || 3800;
  return new Promise(function (resolve, reject) {
    var settled = false;
    var timer = setTimeout(function () {
      if (!settled) {
        settled = true;
        reject(new Error("Timeout"));
      }
    }, ms);
    Promise.resolve(fetch(url, options)).then(function (res) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(res);
      }
    }).catch(function (err) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
  });
}

// Resolves as soon as the first promise produces a truthy value (never stalls on slow peers).
function firstTruthy(promises, maxMs) {
  if (!promises || promises.length === 0) return Promise.resolve(null);
  return new Promise(function (resolve) {
    var settled = 0;
    var done = false;
    var timer = setTimeout(function () {
      if (!done) { done = true; resolve(null); }
    }, maxMs || 3000);
    for (var i = 0; i < promises.length; i++) {
      Promise.resolve(promises[i]).then(function (val) {
        if (val && !done) {
          done = true;
          clearTimeout(timer);
          resolve(val);
        }
      }).catch(function () {}).finally(function () {
        settled++;
        if (settled >= promises.length && !done) {
          done = true;
          clearTimeout(timer);
          resolve(null);
        }
      });
    }
  });
}

function getHostFromUrl(u) {
  var m = String(u || "").match(/^https?:\\/\\/([^/:]+)/i);
  return m ? m[1].toLowerCase() : "";
}

function isHostCircuitOpen(u) {
  var h = getHostFromUrl(u);
  if (!h) return false;
  var until = HOST_FAIL_UNTIL[h] || 0;
  if (until && Date.now() < until) return true;
  if (until && Date.now() >= until) {
    HOST_FAIL_UNTIL[h] = 0;
    HOST_FAIL_COUNTS[h] = 0;
  }
  return false;
}

function recordHostOutcome(u, ok) {
  var h = getHostFromUrl(u);
  if (!h) return;
  if (ok) {
    HOST_FAIL_COUNTS[h] = 0;
    HOST_FAIL_UNTIL[h] = 0;
    return;
  }
  var c = (HOST_FAIL_COUNTS[h] || 0) + 1;
  HOST_FAIL_COUNTS[h] = c;
  if (c >= 2) HOST_FAIL_UNTIL[h] = Date.now() + 90000;
}

// Resolves early once at least one fast server returns streams (with a short grace window).
function settleFast(promises, graceMs, maxMs) {
  if (!promises || promises.length === 0) return Promise.resolve([]);
  var gMs = graceMs || 700;
  var mMs = maxMs || 3200;
  return new Promise(function (resolve) {
    var results = new Array(promises.length);
    var settled = 0;
    var done = false;
    var graceTimer = null;
    function finish() {
      if (done) return;
      done = true;
      if (graceTimer) clearTimeout(graceTimer);
      clearTimeout(hardTimer);
      var out = [];
      for (var i = 0; i < results.length; i++) {
        var r = results[i];
        if (Array.isArray(r)) {
          for (var j = 0; j < r.length; j++) out.push(r[j]);
        } else if (r) {
          out.push(r);
        }
      }
      resolve(out);
    }
    var hardTimer = setTimeout(finish, mMs);
    for (var i = 0; i < promises.length; i++) {
      (function (idx) {
        Promise.resolve(promises[idx]).then(function (val) {
          results[idx] = val;
          var hasData = Array.isArray(val) ? val.length > 0 : Boolean(val);
          if (hasData && !graceTimer && !done) graceTimer = setTimeout(finish, gMs);
        }).catch(function () {}).finally(function () {
          settled++;
          if (settled >= promises.length) finish();
        });
      })(i);
    }
  });
}

// Resolves the working domain once per session: first 2xx/3xx wins immediately (1.5s cap).
async function resolveMainUrl() {
  var s = getSettings();
  if (s.domain && String(s.domain).trim()) return String(s.domain).trim().replace(/\\/+$/, "");
  if (DOMAIN_CACHE) return DOMAIN_CACHE;
  if (DOMAIN_PROBED) return DEFAULT_MAIN_URL.replace(/\\/+$/, "");
  DOMAIN_PROBED = true;
  if (typeof fetch !== "function") return DEFAULT_MAIN_URL.replace(/\\/+$/, "");
  var candidates = candidateUrls();
  if (candidates.length === 1) {
    DOMAIN_CACHE = candidates[0].replace(/\\/+$/, "");
    return DOMAIN_CACHE;
  }
  var picked = await new Promise(function (resolve) {
    var fallback = null;
    var settled = 0;
    var done = false;
    var timer = setTimeout(function () {
      if (!done) { done = true; resolve(fallback || DEFAULT_MAIN_URL); }
    }, 1600);
    for (var i = 0; i < candidates.length; i++) {
      (function (c) {
        fetchWithTimeout(c, { method: "HEAD", headers: safeHeaders({ "User-Agent": USER_AGENT }) }, 1500)
          .then(function (res) {
            if (!res || res.status >= 500) return;
            if (res.status >= 200 && res.status < 400 && !done) {
              done = true;
              clearTimeout(timer);
              resolve(c);
            } else if (!fallback) {
              fallback = c;
            }
          })
          .catch(function () {})
          .finally(function () {
            settled++;
            if (settled >= candidates.length && !done) {
              done = true;
              clearTimeout(timer);
              resolve(fallback || DEFAULT_MAIN_URL);
            }
          });
      })(candidates[i]);
    }
  });
  DOMAIN_CACHE = String(picked || DEFAULT_MAIN_URL).replace(/\\/+$/, "");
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
    var cookie = "";
    try {
      if (res.headers && typeof res.headers.getSetCookie === "function") {
        var sc = res.headers.getSetCookie();
        if (Array.isArray(sc) && sc.length) {
          cookie = sc.map(function (c) { return String(c || "").split(";")[0]; }).filter(Boolean).join("; ");
        }
      } else if (res.headers && typeof res.headers.get === "function") {
        var rawSc = res.headers.get("set-cookie");
        if (rawSc) {
          cookie = String(rawSc).split(/,(?=[^;,=\\s]+=)/).map(function (c) { return c.split(";")[0].trim(); }).filter(Boolean).join("; ");
        }
      }
    } catch (ce) {}
    return { text: text, url: res.url || url, cookie: cookie };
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

${EPISODE_HELPER}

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
  var current = String(currentBaseUrl || "").replace(/\\/+$/, "");
  for (var i = 0; i < FALLBACK_URLS.length; i++) {
    var d = String(FALLBACK_URLS[i] || "").replace(/\\/+$/, "");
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
  var base = String(baseUrl || "").replace(/\\/+$/, "");
  var baseHost = base.replace(/^https?:\\/\\//, "").toLowerCase();
  var rest = s.replace(/^https?:\\/\\//, "");
  var slash = rest.indexOf("/");
  var host = (slash === -1 ? rest : rest.slice(0, slash)).toLowerCase();
  if (siteKey(host) === siteKey(baseHost)) return s;
  return base + (slash === -1 ? "" : rest.slice(slash));
}

// Search every title variant in parallel; first valid match wins immediately.
async function searchTargetUrl(baseUrl, targetInfo) {
  var searchTitles = (targetInfo && targetInfo.titles ? targetInfo.titles : []).slice(0, 3);
  if (searchTitles.length === 0) return null;
  var runPath = function (path) {
    return firstTruthy(searchTitles.map(function (q) {
      var cleanQ = String(q || "").replace(/[:\\-–—]/g, " ").replace(/\\s+/g, " ").trim();
      var fetchPromise;
      if (path.indexOf("POST:") === 0) {
        var parts = path.slice(5).split("|");
        var endpoint = parts[0] || "/";
        var bodyTpl = parts[1] || "s={query}";
        var bodyStr = bodyTpl.replace("{query}", encodeURIComponent(cleanQ));
        fetchPromise = safeTextFetch(baseUrl + endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: baseUrl + "/",
            Origin: baseUrl
          },
          body: bodyStr,
          timeoutMs: 3500
        });
      } else {
        var sUrl = baseUrl + path.replace("{query}", encodeURIComponent(cleanQ));
        fetchPromise = safeTextFetch(sUrl, { headers: { Referer: baseUrl + "/" }, timeoutMs: 3000 });
      }
      return fetchPromise.then(function (sRes) {
        if (!sRes || !sRes.text) return null;
        return pickBestSearchResult(sRes.text, sRes.url || baseUrl, targetInfo.titles);
      }).catch(function () { return null; });
    }), 3800);
  };
  var first = await runPath(SEARCH_PATHS[0]);
  if (first) return first;
  var fallbacks = SEARCH_PATHS.slice(1, 3);
  if (fallbacks.length > 0) {
    return await firstTruthy(fallbacks.map(runPath), 3200);
  }
  return null;
}

function unpackDeanEdwards(evalText) {
  try {
    var m = evalText.match(/}\\s*\\(\\s*(['"])([\\s\\S]*?)\\1\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(['"])([\\s\\S]*?)\\5\\.split\\(['"]\\|['"]\\)/);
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
    return p.replace(/\\b\\w+\\b/g, function (w) {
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
  var cacheKey = normalizedType + ":" + idStr.split(":")[0];
  var cachedInfo = TARGET_INFO_CACHE[cacheKey];
  if (cachedInfo && Date.now() < cachedInfo.exp) {
    return cachedInfo.val;
  }

  var storeAndReturn = function (val) {
    TARGET_INFO_CACHE[cacheKey] = { val: val, exp: Date.now() + (val && val.titles && val.titles.length ? 1800000 : 60000) };
    return val;
  };

  var malMatch = idStr.match(/^mal:(\\d+)(?::(\\d+))?$/i);
  if (malMatch) {
    var malId = malMatch[1];
    var aniRes = await safeJsonFetch("https://graphql.anilist.co", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "query($idMal: Int){Media(idMal: $idMal, type: ANIME){title{romaji english}}}",
        variables: { idMal: parseInt(malId, 10) }
      }),
      timeoutMs: 2800
    });
    var media = aniRes && aniRes.data && aniRes.data.Media ? aniRes.data.Media : null;
    var malTitles = [];
    if (media && media.title) {
      if (media.title.english) malTitles.push(media.title.english);
      if (media.title.romaji && malTitles.indexOf(media.title.romaji) === -1) malTitles.push(media.title.romaji);
    }
    return storeAndReturn({ titles: malTitles });
  }

  var tmdbKey = getTmdbKey();
  var cleanId = idStr.replace(/^(?:tmdb:|movie:|series:|tv:)/i, "").split(":")[0].trim();
  var tmdbId = null;
  var fallbackTitles = [];

  if (/^tt\\d+$/i.test(cleanId)) {
    var findData = await safeJsonFetch("https://api.themoviedb.org/3/find/" + cleanId + "?api_key=" + tmdbKey + "&external_source=imdb_id", { timeoutMs: 2600 });
    if (findData) {
      var list = (normalizedType === "movie")
        ? (findData.movie_results && findData.movie_results.length ? findData.movie_results : findData.tv_results)
        : (findData.tv_results && findData.tv_results.length ? findData.tv_results : findData.movie_results);
      if (list && list.length > 0) {
        tmdbId = String(list[0].id);
        var fEn = list[0].title || list[0].name;
        var fOrig = list[0].original_title || list[0].original_name;
        if (fEn) fallbackTitles.push(fEn);
        if (fOrig && fallbackTitles.indexOf(fOrig) === -1) fallbackTitles.push(fOrig);
      }
    }
  } else if (/^\\d+$/.test(cleanId)) {
    tmdbId = cleanId;
  }

  if (!tmdbId) {
    if (/^tt\\d+$/i.test(cleanId)) {
      var cmType = normalizedType === "movie" ? "movie" : "series";
      var cmData = await safeJsonFetch("https://v3-cinemeta.strem.io/meta/" + cmType + "/" + cleanId.toLowerCase() + ".json", { timeoutMs: 2400 });
      if (cmData && cmData.meta && cmData.meta.name) {
        return storeAndReturn({ titles: [cmData.meta.name] });
      }
    }
    return storeAndReturn({ titles: [] });
  }

  var details = await safeJsonFetch("https://api.themoviedb.org/3/" + normalizedType + "/" + tmdbId + "?api_key=" + tmdbKey + "&append_to_response=translations", { timeoutMs: 2400 });
  if (!details) return storeAndReturn({ titles: fallbackTitles });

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
  return storeAndReturn({ titles: titles.length ? titles : fallbackTitles });
}

function isJunkMediaUrl(u) {
  var s = String(u || "").toLowerCase();
  if (!s || s.indexOf("http") !== 0) return true;
  if (s.indexOf("media-imdb.com") !== -1 || s.indexOf("imdb.com") !== -1) return true;
  if (s.indexOf("youtube.com") !== -1 || s.indexOf("youtu.be") !== -1) return true;
  if (s.indexOf("doubleclick") !== -1 || s.indexOf("googlesyndication") !== -1) return true;
  if (/\\/(?:trailer|teaser|promo|sample|ads?)\\b|\\/uploads\\/v\\.mp4/i.test(s)) return true;
  if (/\\.(?:jpg|jpeg|png|webp|svg|gif|vtt|srt|css|js)(?:\\?|$)/i.test(s)) return true;
  return false;
}

function detectQuality(url, ctx) {
  var s = String(ctx || "") + " " + String(url || "");
  if (/2160p|\\b4k\\b|uhd/i.test(s)) return "2160p";
  if (/1080p|fhd/i.test(s)) return "1080p";
  if (/720p|\\bhd\\b/i.test(s)) return "720p";
  if (/480p|\\bsd\\b/i.test(s)) return "480p";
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
  if (s.indexOf("auto") !== -1) return 50;
  return 0;
}

var QESEN_SERVERS = {
  "arab hd": "https://arabhd.onl/embed-{id}.html",
  "estream": "https://arabveturk.com/embed-{id}.html",
  "box": "https://youdboox.com/embed-{id}.html",
  "now": "https://extreamnow.org/embed-{id}.html",
  "red hd": "https://iplayerhls.com/e/{id}",
  "pro hd": "https://w.larhu.website/play.php?id={id}"
};

function decodeBase64Str(b64) {
  try {
    var clean = String(b64 || "").replace(/-/g, "+").replace(/_/g, "/");
    if (typeof atob === "function") return atob(clean);
    if (typeof Buffer !== "undefined") return Buffer.from(clean, "base64").toString("utf8");
  } catch (e) {}
  return "";
}

function isNonEmbedAsset(u) {
  return /\\.(?:webp|jpg|jpeg|png|gif|svg|ico|css|js|woff2?|ttf)(?:[?#]|$)|\\/wp-content\\/(?:uploads|themes|plugins)\\/|(?:a-ads\\.com|cdnjs\\.cloudflare\\.com|cdn\\.jsdelivr\\.net|iconscout\\.com|googletagmanager|googlesyndication|doubleclick|facebook\\.com|google\\.com|youtube\\.com|youtu\\.be|imdb\\.com)/i.test(String(u || ""));
}

function resolveRelUrl(base, rel) {
  var r = String(rel || "").trim();
  if (!r) return "";
  if (/^https?:\\/\\//i.test(r)) return r;
  if (r.indexOf("//") === 0) return "https:" + r;
  var origM = String(base || "").match(/^(https?:\\/\\/[^/]+)/i);
  var orig = origM ? origM[1] : "";
  if (r.charAt(0) === "/") return orig + r;
  var cleanBase = String(base || "").split("#")[0].split("?")[0];
  return cleanBase.replace(/\\/[^/]*$/, "/") + r;
}

async function expandHlsQualities(masterUrl, referer, labelPrefix) {
  var out = [];
  var res = await safeTextFetch(masterUrl, {
    headers: {
      "Referer": referer,
      "Accept": "application/vnd.apple.mpegurl,application/x-mpegURL,*/*"
    },
    timeoutMs: 1500
  });
  if (!res || !res.text || res.text.indexOf("#EXT-X-STREAM-INF") === -1) {
    out.push({ url: masterUrl, quality: detectQuality(masterUrl, ""), referer: referer, label: labelPrefix || "HLS" });
    return out;
  }
  var lines = res.text.split(/\\r?\\n/);
  var variants = [];
  var seenQ = {};
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line.indexOf("#EXT-X-STREAM-INF:") !== 0) continue;
    var nextUri = "";
    for (var j = i + 1; j < lines.length; j++) {
      var cand = lines[j].trim();
      if (cand && cand.charAt(0) !== "#") { nextUri = cand; i = j; break; }
    }
    if (!nextUri) continue;
    var resM = line.match(/RESOLUTION=\\d+x(\\d+)/i);
    var bwM = line.match(/BANDWIDTH=(\\d+)/i);
    var q = "720p";
    if (resM) {
      var h = parseInt(resM[1], 10);
      q = h >= 2000 ? "2160p" : (h >= 1000 ? "1080p" : (h >= 700 ? "720p" : (h >= 460 ? "480p" : "360p")));
    } else if (bwM) {
      var b = parseInt(bwM[1], 10);
      q = b >= 2500000 ? "1080p" : (b >= 1000000 ? "720p" : (b >= 500000 ? "480p" : "360p"));
    }
    var absUri = resolveRelUrl(res.url || masterUrl, nextUri);
    if (!absUri || seenQ[q]) continue;
    seenQ[q] = true;
    variants.push({ url: absUri, quality: q, referer: referer, label: (labelPrefix || "HLS") + " (" + q + ")" });
  }
  if (variants.length > 0) {
    for (var v = 0; v < variants.length; v++) out.push(variants[v]);
    if (variants.length > 1) {
      out.push({ url: masterUrl, quality: "Auto", referer: referer, label: (labelPrefix || "HLS") + " (Auto)" });
    }
  } else {
    out.push({ url: masterUrl, quality: detectQuality(masterUrl, ""), referer: referer, label: labelPrefix || "HLS" });
  }
  return out;
}

function collectCandidateEmbeds(html, pageUrl, baseUrl) {
  var embedUrls = [];
  function pushEmb(raw) {
    if (!raw) return;
    var b64Param = String(raw).match(/[?&](?:url|id)=(aHR0cHM[A-Za-z0-9+/=%_-]+)/);
    if (b64Param) {
      var decP = decodeBase64Str(safeDecodeUri(b64Param[1])).trim();
      if (/^https?:\\/\\//i.test(decP)) { pushEmb(decP); return; }
    }
    var eUrl = fixUrl(String(raw).replace(/&amp;/g, "&"), baseUrl);
    if (eUrl && eUrl.indexOf("http") === 0 && eUrl.indexOf("about:blank") === -1 && !isNonEmbedAsset(eUrl) && embedUrls.indexOf(eUrl) === -1) {
      embedUrls.push(eUrl);
    }
  }
  var em;
  // a) iframes & data-* attributes
  var embedRegex = /(?:<iframe[^>]*src|data-embed|data-watch|data-server|data-url|data-iframe|data-video|data-src)=["']([^"']+)["']/gi;
  while ((em = embedRegex.exec(html)) !== null) pushEmb(em[1]);
  // b) loadIframe(this, 'https://...') (EGYBET & co.)
  var loadIfr = /loadIframe\\s*\\([^,]+,\\s*["'](https?:\\/\\/[^"']+)["']\\)/gi;
  while ((em = loadIfr.exec(html)) !== null) pushEmb(em[1]);
  // c) Reversed-base64 data-link (TukTukcima & co.)
  var revRe = /data-link=["']([^"']+)["']/gi;
  while ((em = revRe.exec(html)) !== null) {
    var rev = em[1].split("&")[0].split("").reverse().join("");
    var bIdx = rev.indexOf("aHR0cHM6");
    if (bIdx !== -1) {
      var decR = decodeBase64Str(rev.slice(bIdx)).trim();
      if (/^https?:\\/\\//i.test(decR)) pushEmb(decR);
    } else if (em[1].indexOf("http") === 0) {
      pushEmb(em[1]);
    }
  }
  // d) Base64 embed JSON ("Embed":"aHR0cHM6...")
  var b64Json = /"(?:Embed|embed|EmbedUrl|url)"\\s*:\\s*"(aHR0cHM[A-Za-z0-9+/=\\\\]+)"/g;
  while ((em = b64Json.exec(html)) !== null) {
    var decJ = decodeBase64Str(em[1].replace(/\\\\\\//g, "/")).trim();
    if (/^https?:\\/\\//i.test(decJ)) pushEmb(decJ);
  }
  // e) Qesen-style ?post=<base64 JSON {servers:[{name,id}]}> (Krmzy, Eseek & co.)
  var qRe = /href=["']([^"']*[?&]post=([A-Za-z0-9+/=%]+)[^"']*)["']/gi;
  while ((em = qRe.exec(html)) !== null) {
    try {
      var qJson = JSON.parse(decodeBase64Str(safeDecodeUri(em[2])));
      var qSrvs = (qJson && qJson.servers) || [];
      for (var qi = 0; qi < qSrvs.length; qi++) {
        var tpl = QESEN_SERVERS[String(qSrvs[qi].name || "").toLowerCase().trim()];
        if (tpl && qSrvs[qi].id) pushEmb(tpl.replace("{id}", encodeURIComponent(String(qSrvs[qi].id))));
      }
      pushEmb(em[1]);
    } catch (e) {}
  }
  // f) External video-host links (/e/, /d/, /v/, /f/, /embed-...)
  var pageHostM = String(pageUrl || "").match(/^https?:\\/\\/([^/]+)/i);
  var pageHost = pageHostM ? pageHostM[1].toLowerCase() : "";
  var hostRe = /href=["'](https?:\\/\\/[^"']+\\/(?:e|d|v|f|embed|embed-[^"'/]+)\\/?[A-Za-z0-9_-]*[^"']*)["']/gi;
  while ((em = hostRe.exec(html)) !== null) {
    var hm = em[1].match(/^https?:\\/\\/([^/]+)/i);
    if (hm && hm[1].toLowerCase() !== pageHost && !/twitter|whatsapp|telegram|pinterest/i.test(hm[1])) {
      pushEmb(em[1].replace(/\\/d\\/([A-Za-z0-9]+).*$/, "/e/$1"));
    }
  }
  return embedUrls;
}

async function resolveOneEmbedPage(emb, refererUrl, idxLabel, allowHop) {
  var out = [];
  if (isHostCircuitOpen(emb)) return out;
  var eRes = await safeTextFetch(emb, { headers: { Referer: refererUrl }, timeoutMs: 2600 });
  if (!eRes || !eRes.text) {
    recordHostOutcome(emb, false);
    return out;
  }
  recordHostOutcome(emb, true);
  var eHtml = eRes.text.replace(/\\\\\\//g, "/");
  var finalEmb = eRes.url || emb;

  // DoodStream /pass_md5/ handshake
  var doodM = eHtml.match(/\\/pass_md5\\/[^'"\\s]+/);
  if (doodM) {
    var origM = finalEmb.match(/^(https?:\\/\\/[^/]+)/i);
    if (origM) {
      var dBase = await safeTextFetch(origM[1] + doodM[0], { headers: { Referer: finalEmb }, timeoutMs: 3000 });
      if (dBase && dBase.text && /^https?:\\/\\//.test(dBase.text.trim())) {
        var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
        var rnd = ""; for (var ri = 0; ri < 10; ri++) rnd += chars.charAt(Math.floor(Math.random() * chars.length));
        var tok = doodM[0].split("/").pop();
        out.push({ url: dBase.text.trim() + rnd + "?token=" + tok + "&expiry=" + Date.now(), quality: "720p", referer: origM[1] + "/", label: idxLabel });
        return out;
      }
    }
  }

  var pbMatch = eHtml.match(/https?:\\/\\/[^"'\\s]+\\/api\\/videos\\/[^"'\\s]+\\/playback[^"'\\s]*/i);
  if (pbMatch) {
    var pbJson = await safeJsonFetch(pbMatch[0], { headers: { Referer: finalEmb }, timeoutMs: 3000 });
    if (pbJson && pbJson.url && !isJunkMediaUrl(pbJson.url)) {
      out.push({ url: pbJson.url, quality: detectQuality(pbJson.url, ""), referer: finalEmb, label: idxLabel });
    }
  }

  var evalBlocks = eHtml.match(/eval\\s*\\(\\s*function\\s*\\(\\s*p\\s*,\\s*a\\s*,\\s*c\\s*,\\s*k\\s*,\\s*e\\s*,\\s*[dr]\\s*\\)[\\s\\S]{1,18000}/gi) || [];
  for (var eb = 0; eb < evalBlocks.length; eb++) {
    var unp = unpackDeanEdwards(evalBlocks[eb]);
    if (unp) {
      var um = unp.match(/https?:\\/\\/[^\\s"'<>\\\\]+\\.(?:m3u8|mp4)[^\\s"'<>\\\\]*/gi) || [];
      for (var k = 0; k < um.length; k++) {
        if (!isJunkMediaUrl(um[k])) {
          out.push({ url: um[k], quality: detectQuality(um[k], unp), referer: finalEmb, label: idxLabel });
        }
      }
    }
  }

  var dm = eHtml.match(/https?:\\/\\/[^\\s"'<>\\\\]+\\.(?:m3u8|mp4)[^\\s"'<>\\\\]*/gi) || [];
  for (var j = 0; j < dm.length; j++) {
    if (!isJunkMediaUrl(dm[j])) {
      out.push({ url: dm[j], quality: detectQuality(dm[j], ""), referer: finalEmb, label: idxLabel });
    }
  }

  // Hex-encoded media URLs (e.g. govid.live: "68747470733a2f2f...6d337538...")
  var hexMatches = eHtml.match(/["']((?:68747470733a2f2f|687474703a2f2f)[0-9a-f]{16,})["']/gi) || [];
  for (var hx = 0; hx < hexMatches.length; hx++) {
    var hexStr = hexMatches[hx].slice(1, -1);
    var decHex = "";
    for (var hi = 0; hi + 1 < hexStr.length; hi += 2) {
      decHex += String.fromCharCode(parseInt(hexStr.substr(hi, 2), 16));
    }
    if (/^https?:\\/\\/.+\\.(?:m3u8|mp4)(?:[?#]|$)/i.test(decHex) && !isJunkMediaUrl(decHex)) {
      out.push({ url: decHex, quality: detectQuality(decHex, ""), referer: finalEmb, label: idxLabel });
    }
  }

  // 1-hop wrapper fallback (parallel)
  if (out.length === 0 && allowHop) {
    var origM2 = finalEmb.match(/^(https?:\\/\\/[^/]+)/i);
    var innerList = collectCandidateEmbeds(eHtml, finalEmb, origM2 ? origM2[1] : finalEmb)
      .filter(function (u) { return u !== finalEmb; })
      .slice(0, 2);
    if (innerList.length > 0) {
      var hopRes = await settleFast(innerList.map(function (u) {
        return resolveOneEmbedPage(u, finalEmb, idxLabel, false);
      }), 600, 3000);
      for (var io = 0; io < hopRes.length; io++) out.push(hopRes[io]);
    }
  }
  return out;
}

async function extractMediaFromHtml(htmlRaw, pageUrl, baseUrl) {
  var results = [];
  if (!htmlRaw) return results;
  var html = htmlRaw.replace(/\\\\\\//g, "/");

  // 1. Direct <source> / <video> tags
  var srcRegex = /<(?:source|video)[^>]*src=["']([^"']+)["'][^>]*>/gi;
  var sm;
  while ((sm = srcRegex.exec(html)) !== null) {
    var src = fixUrl(sm[1], baseUrl);
    if (src && !isJunkMediaUrl(src) && (src.indexOf(".mp4") !== -1 || src.indexOf(".m3u8") !== -1)) {
      var qM = sm[0].match(/size=["']?(\\d+)["']?/i);
      results.push({
        url: src,
        quality: qM ? (qM[1] + "p") : detectQuality(src, sm[0]),
        referer: pageUrl,
        label: "Direct"
      });
    }
  }

  // 2. Dean Edwards packed JS
  var evalMatches = html.match(/eval\\s*\\(\\s*function\\s*\\(\\s*p\\s*,\\s*a\\s*,\\s*c\\s*,\\s*k\\s*,\\s*e\\s*,\\s*d\\s*\\)[\\s\\S]{1,15000}/gi) || [];
  for (var eIdx = 0; eIdx < evalMatches.length; eIdx++) {
    var unpacked = unpackDeanEdwards(evalMatches[eIdx]);
    if (unpacked) {
      var packedMedia = unpacked.match(/https?:\\/\\/[^\\s"'<>\\\\]+\\.(?:m3u8|mp4)[^\\s"'<>\\\\]*/gi) || [];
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
  var directMatches = html.match(/https?:\\/\\/[^\\s"'<>\\\\]+\\.(?:m3u8|mp4)[^\\s"'<>\\\\]*/gi) || [];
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

  // 4. Iframes / data-* / Qesen ?post= / loadIframe / base64 embeds (parallel with early settlement)
  if (results.length < 2) {
    var embedUrls = collectCandidateEmbeds(html, pageUrl, baseUrl);
    var embedTargets = embedUrls.slice(0, 6);
    var embedResults = await settleFast(embedTargets.map(function (emb, idx) {
      return resolveOneEmbedPage(emb, pageUrl, "Server " + (idx + 1), true);
    }), 700, 3200);
    for (var er = 0; er < embedResults.length; er++) {
      results.push(embedResults[er]);
    }
  }

  // 5. Expand top HLS master playlists in PARALLEL (eliminates sequential HLS waterfall)
  var dedup = [];
  var seenRaw = {};
  for (var ri = 0; ri < results.length; ri++) {
    var rItem = results[ri];
    if (!rItem || !rItem.url || seenRaw[rItem.url]) continue;
    seenRaw[rItem.url] = true;
    dedup.push(rItem);
  }
  var toExpand = dedup.slice(0, 3);
  var rest = dedup.slice(3, 10);
  var expandedLists = await Promise.all(toExpand.map(function (item) {
    if (item.url.indexOf(".m3u8") !== -1) {
      return expandHlsQualities(item.url, item.referer || pageUrl, item.label || "HLS");
    }
    return Promise.resolve([item]);
  }));
  var expanded = [];
  for (var el = 0; el < expandedLists.length; el++) {
    for (var vi = 0; vi < expandedLists[el].length; vi++) expanded.push(expandedLists[el][vi]);
  }
  for (var rk = 0; rk < rest.length; rk++) expanded.push(rest[rk]);
  return expanded;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    var idParts = String(tmdbId || "").split(":");
    if (idParts.length >= 3 && (season == null || episode == null)) {
      if (season == null && /^\\d+$/.test(idParts[1])) season = parseInt(idParts[1], 10);
      if (episode == null && /^\\d+$/.test(idParts[2])) episode = parseInt(idParts[2], 10);
    }

    var streamCacheKey = String(tmdbId || "") + "|" + String(mediaType || "") + "|" + String(season || "") + "|" + String(episode || "");
    var cachedStreams = STREAM_CACHE[streamCacheKey];
    if (cachedStreams && Date.now() < cachedStreams.exp) {
      return cachedStreams.val;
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
            title: (ch.name || "Live Channel") + " \\u2022 Live Stream",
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
      STREAM_CACHE[streamCacheKey] = { val: out, exp: Date.now() + (out.length ? 180000 : 20000) };
      return out;
    }

    // Run domain probe and target metadata resolution in PARALLEL
    var boot = await Promise.all([
      resolveMainUrl(),
      resolveTargetInfo(tmdbId, mediaType)
    ]);
    var mainUrl = boot[0];
    var targetInfo = boot[1];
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
        : await searchTargetUrl(baseUrl, targetInfo);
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
      // 1-hop season page lookup (e.g. Animerco /animes/... -> /seasons/...-season-1/ -> /episodes/...)
      if (!epUrl) {
        var seasonLinks = [];
        var sRe = /href=["'](https?:\\/\\/[^"'#]+\\/seasons\\/[^"'#]+)["']/gi;
        var sm;
        while ((sm = sRe.exec(html)) !== null) {
          if (seasonLinks.indexOf(sm[1]) === -1) seasonLinks.push(sm[1]);
        }
        if (seasonLinks.length > 0) {
          var sNum = season != null ? String(season) : "1";
          var pickedSeason = seasonLinks.find(function (u) { return new RegExp("(?:season|s)[\\\\-_]?" + sNum + "(?:\\\\b|\\\\/|$)", "i").test(u); })
            || seasonLinks.find(function (u) { return /season/i.test(u); })
            || seasonLinks[0];
          var sRes = await safeTextFetch(pickedSeason, { headers: { Referer: finalPageUrl } });
          if (sRes && sRes.text) {
            epUrl = findEpisodeUrl(sRes.text, sRes.url || pickedSeason, season, episode);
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

    // DooPlay / Animerco player_ajax server resolver
    var dtSecM = html.match(/var\\s+dtAjax\\s*=\\s*\\{[^}]*["']security["']\\s*:\\s*["']([^"']+)["']/i);
    if (dtSecM) {
      var dpOriginM = String(finalPageUrl || "").match(/^(https?:\\/\\/[^/?#]+)/i);
      var dpOrigin = dpOriginM ? dpOriginM[1] : mainUrl;
      var dpRe = /data-type=["']([^"']+)["'][^>]*data-post=["'](\\d+)["'][^>]*data-nume=["'](\\d+)["']/gi;
      var dpItems = [];
      var dpm;
      while ((dpm = dpRe.exec(html)) !== null && dpItems.length < 5) {
        dpItems.push({ type: dpm[1], post: dpm[2], nume: dpm[3] });
      }
      if (dpItems.length > 0) {
        var dpEmbeds = await Promise.all(dpItems.map(async function (it) {
          var pj = await safeJsonFetch(dpOrigin + "/wp-admin/admin-ajax.php", {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              "X-Requested-With": "XMLHttpRequest",
              "Referer": finalPageUrl,
              "Origin": dpOrigin
            },
            body: "action=player_ajax&post=" + encodeURIComponent(it.post) + "&nume=" + encodeURIComponent(it.nume) + "&type=" + encodeURIComponent(it.type) + "&security=" + encodeURIComponent(dtSecM[1]),
            timeoutMs: 3200
          });
          return (pj && pj.embed_url) ? ('<iframe src="' + String(pj.embed_url).replace(/\\\\\\//g, "/") + '"></iframe>') : "";
        }));
        var dpJoined = dpEmbeds.filter(Boolean).join("\\n");
        if (dpJoined) html = dpJoined + "\\n" + html;
      }
    }

    // Check if there is an intermediate watch link (e.g. a.watch_player, a.xtgo, .../watch/, ...//watch, /watch/?id=...)
    var pageOriginM = String(finalPageUrl || "").match(/^(https?:\\/\\/[^/?#]+)/i);
    var pageOrigin = pageOriginM ? pageOriginM[1] : mainUrl;
    var watchCookie = pageRes.cookie || "";
    var watchUrlUsed = finalPageUrl;
    var watchBtnMatch = html.match(/<a[^>]*href=["']([^"']+)["'][^>]*class=["'][^"']*(?:watch_player|xtgo|link-show)[^"']*["']|<a[^>]*class=["'][^"']*(?:watch_player|xtgo|link-show)[^"']*["'][^>]*href=["']([^"']+)["']|<a[^>]*href=["'](https?:\\/\\/[^"'/?#]+(?:\\/[^"'?#]+\\/+watch(?:\\/[^"'#]*)?|\\/watch\\/[^"'?#]+))["']|<a[^>]*href=["'](\\/watch\\/?\\?[^"'#]+)["']/i);
    if (watchBtnMatch) {
      var rawWatchUrl = watchBtnMatch[1] || watchBtnMatch[2] || watchBtnMatch[3] || watchBtnMatch[4];
      if (rawWatchUrl) {
        var normWatchUrl = String(rawWatchUrl).replace(/([^:])\\/\\/+watch\\b/i, "$1/watch");
        var wUrl = fixUrl(normWatchUrl, pageOrigin);
        if (wUrl && wUrl !== finalPageUrl) {
          var wRes = await safeTextFetch(wUrl, { headers: { Referer: finalPageUrl } });
          if (wRes && wRes.text) {
            html = wRes.text + "\\n" + html;
            watchUrlUsed = wRes.url || wUrl;
            if (wRes.cookie) watchCookie = wRes.cookie;
          }
        }
      }
    }

    // Shahid4u /watch/resolve AJAX server resolver
    var keyM = html.match(/watchResolveKey\\s*=\\s*["']([^"']+)["']/);
    var csrfM = html.match(/csrfToken\\s*=\\s*["']([^"']+)["']/);
    var rUrlM = html.match(/resolveUrl\\s*=\\s*["']([^"']+)["']/);
    var srvsM = html.match(/const\\s+servers\\s*=\\s*(\\[[\\s\\S]*?\\]);/);
    if (keyM && csrfM && rUrlM && srvsM) {
      try {
        var srvList = JSON.parse(srvsM[1]);
        var rEndpoint = rUrlM[1].replace(/\\\\\\//g, "/");
        var rOriginM = String(watchUrlUsed || "").match(/^(https?:\\/\\/[^/?#]+)/i);
        var rOrigin = rOriginM ? rOriginM[1] : pageOrigin;
        var resolvedParts = await Promise.all(srvList.slice(0, 4).map(async function (srv) {
          if (!srv || !srv.resolve_token) return "";
          var rHdrs = {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "X-CSRF-TOKEN": csrfM[1],
            "X-Requested-With": "XMLHttpRequest",
            "Referer": watchUrlUsed,
            "Origin": rOrigin
          };
          if (watchCookie) rHdrs["Cookie"] = watchCookie;
          var rJson = await safeJsonFetch(rEndpoint, {
            method: "POST",
            headers: rHdrs,
            body: JSON.stringify({ key: keyM[1], token: srv.resolve_token }),
            timeoutMs: 3200
          });
          if (!rJson || !rJson.url) return "";
          var mUrl = fixUrl(rJson.url, rOrigin);
          var mHdrs = { Referer: watchUrlUsed };
          if (watchCookie) mHdrs["Cookie"] = watchCookie;
          var mRes = await safeTextFetch(mUrl, { headers: mHdrs, timeoutMs: 3200 });
          return (mRes && mRes.text) ? mRes.text : "";
        }));
        var joinedResolved = resolvedParts.filter(Boolean).join("\\n");
        if (joinedResolved) html = joinedResolved + "\\n" + html;
      } catch (se) {}
    }

    var extracted = await extractMediaFromHtml(html, finalPageUrl, mainUrl);
    var streams = [];
    var seen = {};

    for (var k = 0; k < extracted.length; k++) {
      var item = extracted[k];
      if (!item || !item.url || seen[item.url]) continue;
      seen[item.url] = true;
      var isHls = item.url.indexOf(".m3u8") !== -1;
      var refUrl = item.referer || finalPageUrl;
      var origM2 = String(refUrl || "").match(/^(https?:\\/\\/[^\\/?#]+)/i);
      var refOrigin = origM2 ? origM2[1] : "";
      var streamHdrs = {
        "User-Agent": USER_AGENT,
        "Referer": refUrl
      };
      if (refOrigin) streamHdrs["Origin"] = refOrigin;
      streams.push({
        name: PROVIDER_NAME + " - " + (item.quality || "HD"),
        title: PROVIDER_NAME + " \\u2022 " + (item.label || "Stream") + " (" + (isHls ? "HLS" : "MP4") + ")",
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

    STREAM_CACHE[streamCacheKey] = { val: streams, exp: Date.now() + (streams.length ? 180000 : 20000) };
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
`;
}

fs.mkdirSync(PROVIDERS_DIR, { recursive: true });

let generatedCount = 0;
for (const p of PROVIDERS_CATALOG) {
  const filename = path.join(PROVIDERS_DIR, `${p.id}.js`);
  if (p.preserveFile && fs.existsSync(filename)) {
    continue;
  }
  const code = buildProviderSource(p);
  fs.writeFileSync(filename, code, "utf8");
  generatedCount++;
}

// Write unified single-group manifest.json (all playback links grouped under one "Arabic Nuvio" tab)
const UNIFIED_SCRAPER = {
  id: "arabic-nuvio",
  name: "Arabic Nuvio",
  description: "All-in-One Arabic Nuvio Provider — Groups playback links from Shabakaty Cinemana, CEE, VixSrc, EgyBeest, Akwam, 3isk, MySeed, AlooyTv, QDrama, RamoFlix, FlixMomo & 40+ Arabic sources in one unified group.",
  version: "2.1.0",
  author: "SafaaSalam",
  supportedTypes: ["movie", "tv"],
  filename: "providers/arabic-nuvio.js",
  enabled: true,
  logo: `${RAW_BASE}/assets/icons/Arabic-Nuvio.png`,
  contentLanguage: ["ar"],
  formats: ["mp4", "hls", "m3u8"],
  supportsExternalPlayer: true,
};

const manifest = {
  name: "Arabic Nuvio",
  description: "All-in-One Arabic Nuvio Provider — Groups all playback links from Shabakaty Cinemana, CEE, VixSrc, EgyBeest, Akwam, 3isk, MySeed, AlooyTv, QDrama & 40+ Arabic sources into one unified Arabic Nuvio group.",
  version: "2.1.0",
  author: "SafaaSalam",
  logo: `${RAW_BASE}/assets/icons/Arabic-Nuvio.png`,
  scrapers: [UNIFIED_SCRAPER],
};

fs.writeFileSync(path.join(ROOT_DIR, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

// Write unified plugins.json
const plugins = [
  {
    id: UNIFIED_SCRAPER.id,
    name: UNIFIED_SCRAPER.name,
    internalName: UNIFIED_SCRAPER.name,
    description: UNIFIED_SCRAPER.description,
    version: 3,
    authors: ["SafaaSalam"],
    language: "ar",
    status: 1,
    tvTypes: ["Movie", "TvSeries", "Anime", "AsianDrama", "Live"],
    iconUrl: UNIFIED_SCRAPER.logo,
    mainUrl: "https://arabic-nuvio-addon.arabic-nuvio.workers.dev",
    url: `${RAW_BASE}/providers/arabic-nuvio.js`,
  },
];

fs.writeFileSync(path.join(ROOT_DIR, "plugins.json"), JSON.stringify(plugins, null, 2) + "\n", "utf8");

console.log(`Generated ${generatedCount} individual provider JS files. Unified manifest.json & plugins.json: 1 group ("${UNIFIED_SCRAPER.name}").`);

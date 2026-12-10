const fs = require('fs');
const path = require('path');

const ROOT_DIR = process.cwd();
const SITES_PATH = path.join(ROOT_DIR, 'sites.json');
const ARTICLES_PATH = path.join(ROOT_DIR, 'articles.json');
const CUSTOM_ARTICLES_PATH = path.join(ROOT_DIR, 'custom-articles.json');
const NEWS_DIR = path.join(ROOT_DIR, 'news');
const SITEMAP_PATH = path.join(ROOT_DIR, 'sitemap.xml');
const ROBOTS_PATH = path.join(ROOT_DIR, 'robots.txt');

const SITE_BASE_URL = (process.env.SITE_BASE_URL || 'https://24newsglobal.com').replace(/\/+$/, '');
const SCRAPER_API_URL = (process.env.SCRAPER_API_URL || '').replace(/\/+$/, '');
const ADMIN_TEST_SECRET = (process.env.ADMIN_TEST_SECRET || '').trim();

const MAX_AGE_DAYS = 30;
const MAX_AGE_MS = MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
const MAX_ITEMS_PER_SITE = 50;
const MAX_TOTAL_ARTICLES = 1000;

const STATIC_CATEGORIES = [
  { name: 'All', label: 'Home' },
  { name: 'Top Stories', label: 'Top Stories' },
  { name: 'World', label: 'World' },
  { name: 'Politics', label: 'Politics' },
  { name: 'Technology', label: 'Technology' },
  { name: 'Economy', label: 'Economy' },
  { name: 'Sports', label: 'Sports' },
  { name: 'Science', label: 'Science' },
  { name: 'Lifestyle', label: 'Lifestyle' },
  { name: 'Entertainment', label: 'Entertainment' },
  { name: 'Crypto', label: 'Crypto' },
  { name: 'Auto', label: 'Auto' },
  { name: 'Travel', label: 'Travel' }
];

const BOT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9,az;q=0.8'
};

function decodeEntities(str = '') {
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '...')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .trim();
}

function stripHtml(html = '') {
  return decodeEntities(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escHtml(str = '') {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resolveUrl(rawUrl, baseUrl) {
  const clean = decodeEntities(rawUrl || '').replace(/\\/g, '/').trim();
  if (!clean || clean.startsWith('data:') || clean.startsWith('blob:')) return '';
  try {
    const u = new URL(clean, baseUrl);
    return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : '';
  } catch {
    return '';
  }
}

function upgradeImageQuality(url = '') {
  if (!url) return '';
  let upgraded = url;

  upgraded = upgraded
    .replace(/(ichef\.bbci\.co\.uk\/(?:ace\/standard|news)\/)\d{2,4}(\/)/i, '$11024$2')
    .replace(/\/resize\/\d{2,3}\//i, '/resize/1200/')
    .replace(/\/w_\d{2,3}(,|\b)/i, '/w_1200$1')
    .replace(/\/width\/\d{2,3}\//i, '/width/1200/');

  try {
    const u = new URL(upgraded);
    for (const key of ['w', 'width', 'size']) {
      const val = u.searchParams.get(key);
      if (val && /^\d+$/.test(val) && Number(val) > 0 && Number(val) < 1000) {
        u.searchParams.set(key, '1200');
      }
    }
    upgraded = u.toString();
  } catch {}

  return upgraded;
}

function isBadImage(url = '') {
  const low = url.toLowerCase();

  const sizeSuffix = low.match(/-(\d{1,3})x(\d{1,3})\.(jpg|jpeg|png|webp)(?:$|\?)/i);
  if (sizeSuffix) {
    const w = Number(sizeSuffix[1]);
    const h = Number(sizeSuffix[2]);
    if (w < 600 || h < 320) return true;
  }

  const badTokens = [
    'logo', 'favicon', 'avatar', 'spinner', 'loader', 'loading',
    'placeholder', 'nophoto', 'no-photo', 'no_image', 'default-image',
    '1x1', 'pixel', 'tracking', 'doubleclick', 'googlesyndication',
    'sprite', '.svg', 'icon', 'badge', 'button', 'author', 'profile',
    'share', 'social', 'promo', 'banner-ad', 'advert'
  ];

  return badTokens.some((token) => low.includes(token));
}

function slugifyTitle(title = '', id = '') {
  const azMap = {
    'ə': 'e', 'Ə': 'e', 'ı': 'i', 'İ': 'i', 'ö': 'o', 'Ö': 'o',
    'ü': 'u', 'Ü': 'u', 'ş': 's', 'Ş': 's', 'ç': 'c', 'Ç': 'c',
    'ğ': 'g', 'Ğ': 'g'
  };
  const replaced = String(title || '')
    .split('')
    .map((ch) => azMap[ch] || ch)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 75);

  const shortId = String(id || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-8) || Math.random().toString(36).slice(2, 8);

  return `${replaced || 'news'}-${shortId}.html`;
}

function extractImageFromItem(itemXml = '', baseUrl = '') {
  const patterns = [
    /<media:content[^>]+url=["']([^"']+)["']/i,
    /<enclosure[^>]+url=["']([^"']+)["'][^>]*type=["']image\//i,
    /<enclosure[^>]+url=["']([^"']+)["']/i,
    /<media:thumbnail[^>]+url=["']([^"']+)["']/i,
    /<img[^>]+src=["']([^"']+)["']/i
  ];
  for (const re of patterns) {
    const m = itemXml.match(re);
    if (m && m[1]) {
      const full = upgradeImageQuality(resolveUrl(m[1], baseUrl));
      if (full && !isBadImage(full)) return full;
    }
  }
  return '';
}

function parseFeedItems(xmlText = '', feedUrl = '') {
  const rssBlocks = [...xmlText.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)];
  const atomBlocks = [...xmlText.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)];
  const blocks = rssBlocks.length ? rssBlocks : atomBlocks;

  return blocks
    .map((b) => {
      const itemXml = b[1] || '';
      const title = stripHtml((itemXml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');

      const linkTag = (itemXml.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i) || [])[1] || '';
      const linkHref = (itemXml.match(/<link\b[^>]*href=["']([^"']+)["']/i) || [])[1] || '';
      const link = resolveUrl(linkTag || linkHref, feedUrl);

      const rawDesc =
        (itemXml.match(/<content:encoded\b[^>]*>([\s\S]*?)<\/content:encoded>/i) || [])[1] ||
        (itemXml.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i) || [])[1] ||
        (itemXml.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i) || [])[1] ||
        (itemXml.match(/<content\b[^>]*>([\s\S]*?)<\/content>/i) || [])[1] ||
        '';
      const summary = stripHtml(rawDesc);

      const pubDate = decodeEntities(
        (itemXml.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1] ||
        (itemXml.match(/<published\b[^>]*>([\s\S]*?)<\/published>/i) || [])[1] ||
        (itemXml.match(/<updated\b[^>]*>([\s\S]*?)<\/updated>/i) || [])[1] ||
        (itemXml.match(/<dc:date\b[^>]*>([\s\S]*?)<\/dc:date>/i) || [])[1] ||
        ''
      );

      const image = extractImageFromItem(itemXml, link || feedUrl);
      return { title, link, summary, image, pubDate };
    })
    .filter((x) => x.title && x.link);
}

function isWithinMaxAge(dateStr, cutoffMs) {
  if (!dateStr) return true;
  const parsedMs = Date.parse(dateStr);
  if (Number.isNaN(parsedMs)) return true;
  return parsedMs >= cutoffMs;
}

async function fetchTextWithTimeout(url, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: BOT_HEADERS,
      redirect: 'follow'
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function enrichWithRenderApi(articleUrl) {
  if (!SCRAPER_API_URL) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 22000);
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (ADMIN_TEST_SECRET) {
      headers['x-admin-test-key'] = ADMIN_TEST_SECRET;
      headers['x-admin-test-plan'] = 'ultra';
    }
    const res = await fetch(`${SCRAPER_API_URL}/extract`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ url: articleUrl }),
      signal: controller.signal
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.success ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function extractDirectFromWebpage(articleUrl) {
  try {
    const html = await fetchTextWithTimeout(articleUrl, 12000);

    const metaPatterns = [
      /<meta[^>]+(?:property|name)=["'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["']/i
    ];

    let thumbnail = '';
    for (const re of metaPatterns) {
      const m = html.match(re);
      if (m && m[1]) {
        const candidate = upgradeImageQuality(resolveUrl(m[1], articleUrl));
        if (candidate && !isBadImage(candidate)) {
          thumbnail = candidate;
          break;
        }
      }
    }

    const articleMatch =
      html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ||
      html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
    const contentScope = (articleMatch ? articleMatch[1] : html)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<(header|nav|footer|aside|form)[\s\S]*?<\/\1>/gi, ' ');

    const seenParas = new Set();
    const paragraphs = [];
    const pMatches = [...contentScope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)];

    for (const pm of pMatches) {
      const text = stripHtml(pm[1]);
      if (text.length < 40) continue;
      if (/(cookie|abunə ol|bizi izləyin|bütün hüquqlar qorunur|all rights reserved|subscribe)/i.test(text)) continue;

      const key = text.toLowerCase();
      if (seenParas.has(key)) continue;
      seenParas.add(key);
      paragraphs.push(text);
      if (paragraphs.length >= 25) break;
    }

    const fullBody = paragraphs.join('\n\n');
    return { thumbnail, fullBody };
  } catch {
    return { thumbnail: '', fullBody: '' };
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function formatDate(dateStr) {
  const d = dateStr ? new Date(dateStr) : new Date();
  if (Number.isNaN(d.getTime())) {
    return new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  }
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

function parseTimestamp(dateStr) {
  const ms = Date.parse(dateStr || '');
  return Number.isNaN(ms) ? 0 : ms;
}

function buildStaticCategoriesNav(activeCategory) {
  return STATIC_CATEGORIES.map((cat) => {
    const isActive = String(cat.name).toLowerCase() === String(activeCategory || '').toLowerCase();
    const href = cat.name === 'All'
      ? '../index.html'
      : `../index.html#category=${encodeURIComponent(cat.name)}`;
    return `
      <a href="${href}"
        class="px-3.5 py-1.5 rounded-none font-medium whitespace-nowrap inline-flex items-center transition ${
          isActive
            ? 'bg-sky-600 text-white'
            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-blue-950/60'
        }">
        <span>${escHtml(cat.label)}</span>
      </a>`;
  }).join('');
}

function buildStaticArticleHtml(article, relatedArticles) {
  const pageUrl = `${SITE_BASE_URL}/news/${article.slug}`;
  const description = (article.summary || article.body || article.title)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
  const isoDate = article.publishedAt || new Date().toISOString();

  const paragraphsHtml = String(article.body || article.summary || '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escHtml(p)}</p>`)
    .join('\n        ');

  const relatedHtml = relatedArticles
    .slice(0, 8)
    .map(
      (rel) => `
        <a href="./${escHtml(rel.slug)}"
          class="rounded-none overflow-hidden bg-white dark:bg-[#091226] border border-slate-200 dark:border-transparent group shadow-sm dark:shadow-[0_1px_6px_rgba(255,255,255,0.12)] flex flex-col">
          <div class="relative w-full aspect-video overflow-hidden bg-[#081229] shrink-0">
            <img src="${escHtml(rel.image)}" alt="${escHtml(rel.title)}" loading="lazy" decoding="async" referrerpolicy="no-referrer"
              class="w-full h-full object-cover object-top" />
            <div class="absolute inset-0 bg-white/15 opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none"></div>
          </div>
          <div class="p-3 flex-1 flex flex-col justify-start gap-1">
            <h3 class="text-sm font-semibold leading-snug text-slate-900 dark:text-white line-clamp-2">
              ${escHtml(rel.title)}
            </h3>
          </div>
        </a>`
    )
    .join('\n');

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: article.title,
    description,
    image: article.image ? [article.image] : [],
    datePublished: isoDate,
    dateModified: isoDate,
    articleSection: article.category,
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': pageUrl
    },
    publisher: {
      '@type': 'Organization',
      name: '24NEWSGLOBAL'
    }
  };

  return `<!DOCTYPE html>
<html lang="en-US">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="referrer" content="no-referrer" />
  <title>${escHtml(article.title)} — 24NEWSGLOBAL</title>
  <meta name="description" content="${escHtml(description)}" />
  <meta name="robots" content="index, follow, max-image-preview:large" />
  <link rel="canonical" href="${escHtml(pageUrl)}" />

  <!-- Open Graph / Social SEO -->
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="24NEWSGLOBAL" />
  <meta property="og:title" content="${escHtml(article.title)}" />
  <meta property="og:description" content="${escHtml(description)}" />
  <meta property="og:url" content="${escHtml(pageUrl)}" />
  ${article.image ? `<meta property="og:image" content="${escHtml(article.image)}" />` : ''}

  <!-- Twitter Card -->
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escHtml(article.title)}" />
  <meta name="twitter:description" content="${escHtml(description)}" />
  ${article.image ? `<meta name="twitter:image" content="${escHtml(article.image)}" />` : ''}

  <!-- Schema.org NewsArticle Structured Data -->
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>

  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css" />
  <script>
    tailwind.config = { darkMode: 'class' };
    try {
      if (localStorage.getItem('24newsglobal_theme_v1') === 'dark') {
        document.documentElement.classList.add('dark');
      }
    } catch {}
  </script>
  <style>
    body {
      margin: 0;
      font-family: system-ui, -apple-system, 'Inter', sans-serif;
      overflow-x: hidden;
    }
  </style>
</head>
<body class="bg-[#eff2f6] text-slate-900 dark:bg-[#040814] dark:text-white min-h-screen flex flex-col">

  <!-- Main Header & Always-Visible Categories -->
  <header id="mainHeader" class="sticky top-0 z-40 bg-white/95 dark:bg-[#070d1f]/95 backdrop-blur border-b border-slate-200 dark:border-blue-500/20">
    <div class="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 flex items-center justify-between gap-3 sm:gap-6">
      <a href="../index.html" translate="no" class="notranslate flex items-center gap-2.5 sm:gap-3 text-left shrink-0 group">
        <svg viewBox="0 0 120 120" class="w-12 h-12 sm:w-13 sm:h-13 shrink-0" role="img" aria-label="24 news global">
          <defs>
            <linearGradient id="logoGrad24" x1="12%" y1="8%" x2="88%" y2="92%">
              <stop offset="0%" stop-color="#38bdf8" />
              <stop offset="48%" stop-color="#2563eb" />
              <stop offset="100%" stop-color="#4f46e5" />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="116" height="116" rx="28" ry="28" fill="url(#logoGrad24)" />
          <text x="60" y="67" text-anchor="middle" fill="#ffffff" font-family="system-ui, -apple-system, 'Inter', sans-serif" font-size="60" font-weight="800" letter-spacing="-2.5">24</text>
          <text x="60" y="93" text-anchor="middle" fill="#ffffff" font-family="system-ui, -apple-system, 'Inter', sans-serif" font-size="15.5" font-weight="600" letter-spacing="0.2">news global</text>
        </svg>
        <div>
          <div class="font-bold text-base sm:text-xl tracking-tight leading-none text-slate-900 dark:text-white">
            24NEWS<span class="text-sky-400">GLOBAL</span>
          </div>
        </div>
      </a>

      <div class="flex-1 flex items-center justify-end gap-2.5 min-w-0">
        <form action="../index.html" method="get" class="w-40 sm:w-56 md:w-72 max-w-full flex items-center bg-slate-100 dark:bg-[#0c152b] border border-slate-300 dark:border-blue-500/30 focus-within:border-sky-400 rounded-full px-3.5 py-1.5 transition">
          <i class="fa-solid fa-magnifying-glass text-slate-400 text-xs mr-2 shrink-0"></i>
          <input type="search" name="q" placeholder="Search websites..."
            class="bg-transparent text-xs sm:text-sm w-full outline-none text-slate-900 dark:text-white placeholder:text-slate-400 min-w-0" />
        </form>

        <button id="themeToggleBtn" type="button" title="Switch Theme" aria-label="Toggle theme"
          onclick="const isDark = document.documentElement.classList.toggle('dark'); try { localStorage.setItem('24newsglobal_theme_v1', isDark ? 'dark' : 'light'); } catch {}"
          class="w-9 h-9 rounded-full bg-slate-200 dark:bg-[#0d1832] border border-slate-300 dark:border-blue-500/30 hover:border-sky-400 flex items-center justify-center cursor-pointer shrink-0 transition">
          <i class="fa-solid fa-moon text-slate-700 dark:text-amber-400 text-sm"></i>
        </button>
      </div>
    </div>

    <div class="max-w-7xl mx-auto px-3 sm:px-6 pb-2 pt-0.5">
      <nav aria-label="Categories" class="w-full lg:w-9/12 mx-auto flex items-center justify-start gap-0 overflow-x-auto text-xs divide-x divide-slate-200 dark:divide-blue-500/20">
        ${buildStaticCategoriesNav(article.category)}
      </nav>
    </div>
  </header>

  <!-- Full Article Content -->
  <article class="flex-1 w-full pt-3 sm:py-[6px] pb-6 space-y-6">
    ${article.image ? `
    <div class="w-full max-w-7xl mx-auto px-3 sm:px-6">
      <div class="w-full lg:w-9/12 mx-auto">
        <figure class="w-full aspect-video sm:h-[460px] rounded-none overflow-hidden shadow-xl bg-[#081229]">
          <img src="${escHtml(article.image)}" alt="${escHtml(article.title)}" referrerpolicy="no-referrer"
            class="w-full h-full object-cover object-top" />
        </figure>
      </div>
    </div>` : ''}

    <div class="max-w-7xl w-full mx-auto px-3 sm:px-6 space-y-3 pt-1">
      <div class="w-full lg:w-9/12 mx-auto space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs pb-3 border-b border-slate-300 dark:border-blue-500/25">
          <div class="flex flex-wrap items-center gap-2.5">
            <a href="../index.html#category=${encodeURIComponent(article.category)}" class="text-sky-500 dark:text-sky-400 font-semibold hover:underline">${escHtml(article.category)}</a>
            <time datetime="${escHtml(isoDate)}" class="text-slate-600 dark:text-slate-300 font-medium">${escHtml(article.date)}</time>
            ${article.sourceName ? `<span class="text-slate-500 dark:text-slate-400 font-medium">· ${escHtml(article.sourceName)}</span>` : ''}
          </div>
          ${article.url ? `
          <a href="${escHtml(article.url)}" target="_blank" rel="nofollow noopener noreferrer"
            class="inline-flex items-center gap-1.5 px-3 py-1 bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium transition">
            <span>Original Source</span>
            <i class="fa-solid fa-arrow-up-right-from-square text-[11px]"></i>
          </a>` : ''}
        </div>
        <h1 class="text-xl sm:text-2xl lg:text-3xl font-bold leading-snug text-slate-900 dark:text-white break-words">${escHtml(article.title)}</h1>
      </div>
    </div>

    <div class="max-w-7xl w-full mx-auto px-3 sm:px-6">
      <div class="w-full lg:w-9/12 mx-auto text-[15px] sm:text-base lg:text-[17px] leading-7 sm:leading-8 text-slate-800 dark:text-white break-words space-y-4">
        ${paragraphsHtml}
      </div>
    </div>

    ${relatedHtml ? `
    <section class="max-w-7xl w-full mx-auto px-3 sm:px-6 pt-4 border-t border-slate-200 dark:border-blue-500/20 space-y-4">
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        ${relatedHtml}
      </div>
    </section>` : ''}
  </article>

  <!-- Footer -->
  <footer class="bg-white dark:bg-[#060b18] border-t border-slate-200 dark:border-blue-500/20 py-4 px-3 sm:px-6 text-xs text-slate-500 dark:text-slate-400">
    <div class="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
      <a href="../index.html" translate="no" class="notranslate font-bold text-slate-900 dark:text-white">
        24NEWS<span class="text-sky-400">GLOBAL</span>
      </a>
      <nav class="flex flex-wrap items-center justify-center gap-4 font-medium">
        <a href="../index.html" class="hover:text-sky-500 transition">Home</a>
        <a href="../index.html#contact-section" class="hover:text-sky-500 transition">Contact</a>
      </nav>
      <div>© 2026 24NEWSGLOBAL</div>
    </div>
  </footer>
</body>
</html>`;
}

function generateSeoFiles(allArticles) {
  if (!fs.existsSync(NEWS_DIR)) {
    fs.mkdirSync(NEWS_DIR, { recursive: true });
  }

  const activeSlugs = new Set();

  for (const art of allArticles) {
    if (!art.slug) {
      art.slug = slugifyTitle(art.title, art.id);
    }
    activeSlugs.add(art.slug);

    const related = allArticles.filter(
      (other) => other.id !== art.id && other.category === art.category
    );
    const htmlContent = buildStaticArticleHtml(art, related);
    fs.writeFileSync(path.join(NEWS_DIR, art.slug), htmlContent, 'utf8');
  }

  const existingFiles = fs.readdirSync(NEWS_DIR);
  for (const fileName of existingFiles) {
    if (fileName.endsWith('.html') && !activeSlugs.has(fileName)) {
      try {
        fs.unlinkSync(path.join(NEWS_DIR, fileName));
      } catch {}
    }
  }

  const todayIso = new Date().toISOString().split('T')[0];
  const urlsXml = [
    `  <url>\n    <loc>${escHtml(SITE_BASE_URL)}/</loc>\n    <lastmod>${todayIso}</lastmod>\n    <changefreq>hourly</changefreq>\n    <priority>1.0</priority>\n  </url>`
  ];

  for (const art of allArticles) {
    const lastMod = (art.publishedAt || new Date().toISOString()).split('T')[0];
    urlsXml.push(
      `  <url>\n    <loc>${escHtml(SITE_BASE_URL)}/news/${escHtml(art.slug)}</loc>\n    <lastmod>${lastMod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`
    );
  }

  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlsXml.join('\n')}\n</urlset>\n`;
  fs.writeFileSync(SITEMAP_PATH, sitemapXml, 'utf8');

  const robotsTxt = `User-agent: *\nAllow: /\n\nSitemap: ${SITE_BASE_URL}/sitemap.xml\n`;
  fs.writeFileSync(ROBOTS_PATH, robotsTxt, 'utf8');

  console.log(`Generated ${allArticles.length} static SEO pages, sitemap.xml and robots.txt`);
}

async function run() {
  const nowMs = Date.now();
  const cutoffMs = nowMs - MAX_AGE_MS;

  const sites = readJsonSafe(SITES_PATH, []);
  const existingArticles = readJsonSafe(ARTICLES_PATH, [])
    .filter(
      (a) =>
        isWithinMaxAge(a.publishedAt || a.date, cutoffMs) &&
        a.image &&
        !isBadImage(a.image) &&
        (a.body || '').length > 100
    )
    .map((a) => {
      const upgradedImg = upgradeImageQuality(a.image);
      const id = a.id || `art-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const cleanTitle = decodeEntities(a.title || '');
      const cleanSummary = decodeEntities(a.summary || '');
      const cleanBody = decodeEntities(a.body || '');
      return {
        ...a,
        id,
        title: cleanTitle,
        summary: cleanSummary,
        body: cleanBody,
        slug: a.slug || slugifyTitle(cleanTitle, id),
        image: upgradedImg,
        images: []
      };
    });

  const seenLinks = new Set(
    existingArticles.map((a) => String(a.url || a.link || '').trim()).filter(Boolean)
  );
  const seenTitles = new Set(
    existingArticles.map((a) => String(a.title || '').trim().toLowerCase()).filter(Boolean)
  );

  const newlyCollected = [];

  for (const site of sites) {
    if (!site || site.enabled === false || !site.rss) continue;

    try {
      const xml = await fetchTextWithTimeout(site.rss, 14000);
      const recentItems = parseFeedItems(xml, site.rss)
        .filter((item) => isWithinMaxAge(item.pubDate, cutoffMs))
        .slice(0, MAX_ITEMS_PER_SITE);

      for (let idx = 0; idx < recentItems.length; idx++) {
        const item = recentItems[idx];
        const normTitle = item.title.toLowerCase();
        if (seenLinks.has(item.link) || seenTitles.has(normTitle)) continue;

        seenLinks.add(item.link);
        seenTitles.add(normTitle);

        const apiData = await enrichWithRenderApi(item.link);
        const rawDate = apiData?.head?.published_time || item.pubDate;
        if (!isWithinMaxAge(rawDate, cutoffMs)) continue;

        const direct = await extractDirectFromWebpage(item.link);

        const directThumb = upgradeImageQuality(direct.thumbnail || '');
        const apiImg = upgradeImageQuality(apiData?.thumbnail_url || '');
        const rssImg = upgradeImageQuality(item.image || '');

        let finalImage = '';
        if (directThumb && !isBadImage(directThumb)) {
          finalImage = directThumb;
        } else if (apiImg && !isBadImage(apiImg)) {
          finalImage = apiImg;
        } else if (rssImg && !isBadImage(rssImg)) {
          finalImage = rssImg;
        }

        if (!finalImage) continue;

        let finalBody = decodeEntities(apiData?.deep_data?.pageContent || '');
        if (direct.fullBody && direct.fullBody.length > finalBody.length) {
          finalBody = direct.fullBody;
        }
        if (!finalBody) {
          finalBody = item.summary || `${item.title} — ${site.name}`;
        }

        const finalTitle = decodeEntities(apiData?.name || item.title);
        const finalSummary = decodeEntities(apiData?.description || item.summary || finalBody).slice(0, 240);
        const itemTs = parseTimestamp(rawDate) || (nowMs - idx * 1000);
        const id = `art-${itemTs}-${Math.random().toString(36).slice(2, 6)}`;

        newlyCollected.push({
          id,
          slug: slugifyTitle(finalTitle, id),
          sourceName: site.name,
          title: finalTitle,
          category: site.category || 'Top Stories',
          url: item.link,
          image: finalImage,
          images: [],
          date: formatDate(rawDate),
          publishedAt: new Date(itemTs).toISOString(),
          summary: finalSummary,
          body: finalBody
        });
      }

      console.log(`[OK] ${site.name}`);
    } catch (err) {
      console.warn(`[WARN] ${site.name}: ${err.message}`);
    }
  }

  const merged = [...newlyCollected, ...existingArticles]
    .sort((a, b) => parseTimestamp(b.publishedAt || b.date) - parseTimestamp(a.publishedAt || a.date))
    .slice(0, MAX_TOTAL_ARTICLES);

  fs.writeFileSync(ARTICLES_PATH, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');

  const customArticles = readJsonSafe(CUSTOM_ARTICLES_PATH, [])
    .filter((a) => a && a.title)
    .map((a) => {
      const id = a.id || `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const cleanTitle = decodeEntities(a.title || '');
      return {
        ...a,
        id,
        title: cleanTitle,
        summary: decodeEntities(a.summary || ''),
        body: decodeEntities(a.body || ''),
        slug: a.slug || slugifyTitle(cleanTitle, id),
        category: a.category || 'Top Stories',
        date: a.date || formatDate(),
        publishedAt: a.publishedAt || new Date().toISOString()
      };
    });

  generateSeoFiles([...customArticles, ...merged]);
  console.log(`Added ${newlyCollected.length} full articles. Total: ${merged.length}`);
}

run();

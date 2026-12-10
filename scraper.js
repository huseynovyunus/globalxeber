const fs = require('fs');
const path = require('path');

const ROOT_DIR = process.cwd();
const SITES_PATH = path.join(ROOT_DIR, 'sites.json');
const ARTICLES_PATH = path.join(ROOT_DIR, 'articles.json');
const CUSTOM_ARTICLES_PATH = path.join(ROOT_DIR, 'custom-articles.json');
const NEWS_DIR = path.join(ROOT_DIR, 'news');
const SITEMAP_PATH = path.join(ROOT_DIR, 'sitemap.xml');
const ROBOTS_PATH = path.join(ROOT_DIR, 'robots.txt');

// Öz domenini və ya GitHub Pages ünvanını buraya yaz (sonunda / işarəsi olmadan)
const SITE_BASE_URL = (process.env.SITE_BASE_URL || 'https://huseynovyunus.github.io/qlobalxeber').replace(/\/+$/, '');
const SCRAPER_API_URL = (process.env.SCRAPER_API_URL || '').replace(/\/+$/, '');
const ADMIN_TEST_SECRET = (process.env.ADMIN_TEST_SECRET || '').trim();

const MAX_AGE_DAYS = 30;
const MAX_AGE_MS = MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
const MAX_ITEMS_PER_SITE = 50;
const MAX_TOTAL_ARTICLES = 1000;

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
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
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
    .map((p) => `<p class="mb-4">${escHtml(p)}</p>`)
    .join('\n        ');

  const relatedHtml = relatedArticles
    .slice(0, 8)
    .map(
      (rel) => `
        <a href="./${escHtml(rel.slug)}" class="block bg-white border border-slate-200 overflow-hidden hover:border-sky-400 transition">
          <div class="aspect-video bg-slate-900 overflow-hidden">
            <img src="${escHtml(rel.image)}" alt="${escHtml(rel.title)}" loading="lazy" referrerpolicy="no-referrer" class="w-full h-full object-cover object-top" />
          </div>
          <div class="p-3">
            <div class="text-[11px] font-semibold text-sky-600 mb-1">${escHtml(rel.category)}</div>
            <h3 class="text-sm font-semibold text-slate-900 line-clamp-2">${escHtml(rel.title)}</h3>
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
</head>
<body class="bg-[#eff2f6] text-slate-900 min-h-screen flex flex-col">
  <header class="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
    <div class="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 flex items-center justify-between gap-4">
      <a href="../index.html" class="flex items-center gap-2.5">
        <span class="font-bold text-lg sm:text-xl tracking-tight text-slate-900">
          24NEWS<span class="text-sky-500">GLOBAL</span>
        </span>
      </a>
      <nav class="flex items-center gap-3 text-xs font-medium">
        <a href="../index.html" class="px-3 py-1.5 bg-sky-600 text-white hover:bg-sky-500 transition">Home</a>
        <a href="../index.html#category=${encodeURIComponent(article.category)}" class="px-3 py-1.5 bg-slate-100 text-slate-700 hover:bg-slate-200 transition">${escHtml(article.category)}</a>
      </nav>
    </div>
  </header>

  <main class="flex-1 max-w-4xl w-full mx-auto px-3 sm:px-6 py-6 space-y-6">
    <article class="bg-white border border-slate-200 shadow-sm overflow-hidden">
      ${article.image ? `
      <div class="w-full aspect-video bg-slate-900 overflow-hidden">
        <img src="${escHtml(article.image)}" alt="${escHtml(article.title)}" referrerpolicy="no-referrer" class="w-full h-full object-cover object-top" />
      </div>` : ''}

      <div class="p-4 sm:p-8 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 border-b border-slate-200 pb-3">
          <div class="flex items-center gap-2.5">
            <a href="../index.html#category=${encodeURIComponent(article.category)}" class="text-sky-600 font-semibold hover:underline">${escHtml(article.category)}</a>
            <span>·</span>
            <time datetime="${escHtml(isoDate)}">${escHtml(article.date)}</time>
            ${article.sourceName ? `<span>· ${escHtml(article.sourceName)}</span>` : ''}
          </div>
          ${article.url ? `
          <a href="${escHtml(article.url)}" target="_blank" rel="nofollow noopener noreferrer"
            class="inline-flex items-center gap-1.5 px-3 py-1 bg-sky-600 hover:bg-sky-500 text-white font-medium transition">
            <span>Original Source</span>
            <i class="fa-solid fa-arrow-up-right-from-square text-[10px]"></i>
          </a>` : ''}
        </div>

        <h1 class="text-xl sm:text-3xl font-bold leading-snug text-slate-900">${escHtml(article.title)}</h1>

        <div class="text-base sm:text-[17px] leading-8 text-slate-800 pt-2">
          ${paragraphsHtml}
        </div>
      </div>
    </article>

    ${relatedHtml ? `
    <section class="space-y-3 pt-2">
      <h2 class="text-base font-bold text-slate-900">More in ${escHtml(article.category)}</h2>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        ${relatedHtml}
      </div>
    </section>` : ''}
  </main>

  <footer class="bg-white border-t border-slate-200 py-4 px-3 sm:px-6 text-xs text-slate-500">
    <div class="max-w-7xl mx-auto flex items-center justify-between">
      <a href="../index.html" class="font-bold text-slate-900">24NEWS<span class="text-sky-500">GLOBAL</span></a>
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

  // Köhnəlmiş və siyahıdan çıxmış HTML səhifələri sil
  const existingFiles = fs.readdirSync(NEWS_DIR);
  for (const fileName of existingFiles) {
    if (fileName.endsWith('.html') && !activeSlugs.has(fileName)) {
      try {
        fs.unlinkSync(path.join(NEWS_DIR, fileName));
      } catch {}
    }
  }

  // sitemap.xml yarat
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

  // robots.txt yarat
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
      return {
        ...a,
        id,
        slug: a.slug || slugifyTitle(a.title, id),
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

        let finalBody = apiData?.deep_data?.pageContent || '';
        if (direct.fullBody && direct.fullBody.length > finalBody.length) {
          finalBody = direct.fullBody;
        }
        if (!finalBody) {
          finalBody = item.summary || `${item.title} — ${site.name}`;
        }

        const finalTitle = apiData?.name || item.title;
        const finalSummary = (apiData?.description || item.summary || finalBody).slice(0, 240);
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

  // custom-articles.json məqalələri üçün də statik HTML və sitemap yarat
  const customArticles = readJsonSafe(CUSTOM_ARTICLES_PATH, [])
    .filter((a) => a && a.title)
    .map((a) => {
      const id = a.id || `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      return {
        ...a,
        id,
        slug: a.slug || slugifyTitle(a.title, id),
        category: a.category || 'Top Stories',
        date: a.date || formatDate(),
        publishedAt: a.publishedAt || new Date().toISOString()
      };
    });

  generateSeoFiles([...customArticles, ...merged]);
  console.log(`Added ${newlyCollected.length} full articles. Total: ${merged.length}`);
}

run();

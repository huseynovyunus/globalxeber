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

function safeJsonForScript(obj) {
  return JSON.stringify(obj).replace(/<\//g, '<\\/');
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
      const feedText = stripHtml(rawDesc);

      const pubDate = decodeEntities(
        (itemXml.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1] ||
        (itemXml.match(/<published\b[^>]*>([\s\S]*?)<\/published>/i) || [])[1] ||
        (itemXml.match(/<updated\b[^>]*>([\s\S]*?)<\/updated>/i) || [])[1] ||
        (itemXml.match(/<dc:date\b[^>]*>([\s\S]*?)<\/dc:date>/i) || [])[1] ||
        ''
      );

      return { title, link, feedText, pubDate };
    })
    .filter((x) => x.title && x.link);
}

function isWithinMaxAge(dateStr, cutoffMs) {
  if (!dateStr) return true;
  const parsedMs = Date.parse(dateStr);
  if (Number.isNaN(parsedMs)) return true;
  return parsedMs >= cutoffMs;
}

async function fetchTextWithTimeout(url, timeoutMs = 15000) {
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
  const timer = setTimeout(() => controller.abort(), 25000);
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
    const html = await fetchTextWithTimeout(articleUrl, 15000);

    const articleMatch =
      html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ||
      html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);

    const contentScope = (articleMatch && articleMatch[1].length > 400 ? articleMatch[1] : html)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<(header|nav|footer|aside|form)[\s\S]*?<\/\1>/gi, ' ');

    const seenParas = new Set();
    const paragraphs = [];
    const pMatches = [...contentScope.matchAll(/<(?:p|h2|h3|blockquote)\b[^>]*>([\s\S]*?)<\/(?:p|h2|h3|blockquote)>/gi)];

    for (const pm of pMatches) {
      const text = stripHtml(pm[1]);
      if (text.length < 25) continue;
      if (/(cookie|abunə ol|bizi izləyin|bütün hüquqlar qorunur|all rights reserved|subscribe)/i.test(text)) continue;

      const key = text.toLowerCase();
      if (seenParas.has(key)) continue;
      seenParas.add(key);
      paragraphs.push(text);
    }

    const fullBody = paragraphs.join('\n\n');
    return { fullBody };
  } catch {
    return { fullBody: '' };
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

function buildSeoDataArticleHtml(article) {
  const pageUrl = `${SITE_BASE_URL}/news/${article.slug}`;
  const description = String(article.body || article.title || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
  const isoDate = article.publishedAt || new Date().toISOString();

  const paragraphsHtml = String(article.body || '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `    <p>${escHtml(p)}</p>`)
    .join('\n');

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: article.title,
    description,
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

  const payload = {
    id: article.id,
    slug: article.slug,
    title: article.title,
    category: article.category,
    sourceName: article.sourceName || '',
    url: article.url || '',
    date: article.date || '',
    publishedAt: isoDate,
    body: article.body || ''
  };

  return `<!DOCTYPE html>
<html lang="en-US">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="referrer" content="no-referrer" />
  <title>${escHtml(article.title)} — 24NEWSGLOBAL</title>
  <meta name="description" content="${escHtml(description)}" />
  <meta name="robots" content="index, follow" />
  <link rel="canonical" href="${escHtml(pageUrl)}" />
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="24NEWSGLOBAL" />
  <meta property="og:title" content="${escHtml(article.title)}" />
  <meta property="og:description" content="${escHtml(description)}" />
  <meta property="og:url" content="${escHtml(pageUrl)}" />
  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content="${escHtml(article.title)}" />
  <meta name="twitter:description" content="${escHtml(description)}" />
  <style>
    body { margin: 0; background: #eff2f6; font-family: system-ui, -apple-system, sans-serif; }
    #seo-article-content { max-width: 920px; margin: 16px auto; padding: 16px; background: #fff; opacity: 0; }
  </style>
  <noscript><style>#seo-article-content { opacity: 1 !important; }</style></noscript>
  <script type="application/ld+json">${safeJsonForScript(jsonLd)}</script>
  <script id="article-data" type="application/json">${safeJsonForScript(payload)}</script>
  <script src="../article-shell.js"></script>
</head>
<body>
  <main id="seo-article-content">
    <article>
      <header>
        <p><a href="../index.html">24NEWSGLOBAL</a> · <span>${escHtml(article.category)}</span> · <time datetime="${escHtml(isoDate)}">${escHtml(article.date)}</time></p>
        <h1>${escHtml(article.title)}</h1>
      </header>
${paragraphsHtml}
    </article>
  </main>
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

    const htmlContent = buildSeoDataArticleHtml(art);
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

  console.log(`Generated ${allArticles.length} SEO data pages, sitemap.xml and robots.txt`);
}

async function run() {
  const nowMs = Date.now();
  const cutoffMs = nowMs - MAX_AGE_MS;

  const sites = readJsonSafe(SITES_PATH, []);
  const existingArticles = readJsonSafe(ARTICLES_PATH, [])
    .filter(
      (a) =>
        isWithinMaxAge(a.publishedAt || a.date, cutoffMs) &&
        (a.body || '').trim().length > 50
    )
    .map((a) => {
      const id = a.id || `art-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const cleanTitle = decodeEntities(a.title || '');
      const cleanBody = decodeEntities(a.body || '');
      const { summary: _removedSummary, image: _removedImg, images: _removedImgs, ...rest } = a;
      return {
        ...rest,
        id,
        title: cleanTitle,
        body: cleanBody,
        slug: a.slug || slugifyTitle(cleanTitle, id)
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
      const xml = await fetchTextWithTimeout(site.rss, 15000);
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

        const apiBody = decodeEntities(apiData?.deep_data?.pageContent || '');
        const directBody = decodeEntities(direct.fullBody || '');
        const feedFallback = decodeEntities(item.feedText || '');

        let finalBody = '';
        if (apiBody.length >= directBody.length && apiBody.length > 0) {
          finalBody = apiBody;
        } else if (directBody.length > 0) {
          finalBody = directBody;
        } else {
          finalBody = feedFallback || `${item.title} — ${site.name}`;
        }

        const finalTitle = decodeEntities(apiData?.name || item.title);
        const itemTs = parseTimestamp(rawDate) || (nowMs - idx * 1000);
        const id = `art-${itemTs}-${Math.random().toString(36).slice(2, 6)}`;

        newlyCollected.push({
          id,
          slug: slugifyTitle(finalTitle, id),
          sourceName: site.name,
          title: finalTitle,
          category: site.category || 'Top Stories',
          url: item.link,
          date: formatDate(rawDate),
          publishedAt: new Date(itemTs).toISOString(),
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
      const { summary: _removedSummary, image: _removedImg, images: _removedImgs, ...rest } = a;
      return {
        ...rest,
        id,
        title: cleanTitle,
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

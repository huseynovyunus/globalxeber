const fs = require('fs');
const path = require('path');

const ROOT_DIR = process.cwd();
const SITES_PATH = path.join(ROOT_DIR, 'sites.json');
const ADMIN_INBOX_PATH = path.join(ROOT_DIR, 'admin-inbox.json');
const ARTICLES_DIR = path.join(ROOT_DIR, 'articles');
const CUSTOM_ARTICLES_PATH = path.join(ROOT_DIR, 'custom-articles.json');
const SITEMAP_PATH = path.join(ROOT_DIR, 'sitemap.xml');
const ROBOTS_PATH = path.join(ROOT_DIR, 'robots.txt');

const SITE_BASE_URL = (process.env.SITE_BASE_URL || 'https://24newsglobal.com').replace(/\/+$/, '');
const SCRAPER_API_URL = (process.env.SCRAPER_API_URL || '').replace(/\/+$/, '');
const ADMIN_TEST_SECRET = (process.env.ADMIN_TEST_SECRET || '').trim();

const TIMEZONE = (process.env.TIMEZONE || 'Asia/Baku').trim();
const MAX_ITEMS_PER_SITE = Number(process.env.MAX_ITEMS_PER_SITE || 50);
const MAX_PER_DAY_CATEGORY = Number(process.env.MAX_PER_DAY_CATEGORY || 12);

// İlk işə salma: 10 dekabr 2026-dan bu yana (21 dekabr 2026).
// Sonrakı daimi rejim üçün env-də BACKFILL_START_DATE="" və DAY_OFFSET=0/1 verə bilərsən.
const BACKFILL_START_DATE = (process.env.BACKFILL_START_DATE ?? '2026-12-10').trim();
const DAY_OFFSET = Number(process.env.DAY_OFFSET ?? 0);

const MONTHS_AZ = [
  'yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun',
  'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr'
];

const BOT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9,az;q=0.8'
};

function stripEmojis(str = '') {
  return String(str)
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Component}]/gu, (match) =>
      /^[0-9#*]$/.test(match) ? match : ''
    )
    .replace(/[\uFE0E\uFE0F\u200D\u20E3]/g, '');
}

function cleanJunkLines(str = '') {
  return String(str || '')
    .replace(/This is the title for the native ad\.?/gi, '')
    .replace(/To play this video you need to enable JavaScript in your browser\.?/gi, '')
    .replace(/This video can not be played\.?/gi, '')
    .trim();
}

function normalizeNewlines(str = '') {
  return cleanJunkLines(String(str || ''))
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function decodeEntities(str = '') {
  const decoded = String(str)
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

  return normalizeNewlines(stripEmojis(decoded));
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

  return `${replaced || 'news'}-${shortId}`;
}

function slugifyCategory(cat = '') {
  return String(cat || 'top-stories')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'top-stories';
}

function getDayKey(dateInput) {
  const d = typeof dateInput === 'number' ? new Date(dateInput) : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(d);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return (year && month && day) ? `${year}-${month}-${day}` : '';
}

function formatAzDayLabel(dayKey) {
  const [, m, d] = String(dayKey || '').split('-').map(Number);
  if (!m || !d) return dayKey;
  return `${d} ${MONTHS_AZ[m - 1] || m}`;
}

// 10 dekabrdan bu günə qədər bütün günləri (və ya backfill bitəndə cari günü) qaytarır
function getAllowedDayKeys() {
  const keys = new Set();
  const endMs = Date.now() - DAY_OFFSET * 24 * 60 * 60 * 1000;
  const endKey = getDayKey(endMs);

  if (BACKFILL_START_DATE) {
    const startMatch = BACKFILL_START_DATE.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (startMatch) {
      const startMs = Date.UTC(
        Number(startMatch[1]),
        Number(startMatch[2]) - 1,
        Number(startMatch[3]),
        0, 0, 0
      );
      const safeEndMs = Math.max(startMs, endMs);
      for (let t = startMs; t <= safeEndMs; t += 24 * 60 * 60 * 1000) {
        const k = getDayKey(t);
        if (k) keys.add(k);
      }
      if (endKey) keys.add(endKey);
      return keys;
    }
  }

  if (endKey) keys.add(endKey);
  return keys;
}

function parseTimestamp(dateStr) {
  const ms = Date.parse(dateStr || '');
  return Number.isNaN(ms) ? 0 : ms;
}

function isAllowedDate(dateInput, allowedDayKeys) {
  if (!dateInput) return false;
  const ms = typeof dateInput === 'number' ? dateInput : parseTimestamp(dateInput);
  if (!ms) return false;
  const maxFutureMs = Date.now() + 2 * 60 * 60 * 1000;
  if (ms > maxFutureMs) return false;
  return allowedDayKeys.has(getDayKey(ms));
}

function formatDate(dateStr) {
  const d = dateStr ? new Date(dateStr) : new Date();
  if (Number.isNaN(d.getTime())) {
    return new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  }
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

function extractImageFromFeedItem(itemXml = '', feedUrl = '') {
  const candidates = [
    (itemXml.match(/<media:content\b[^>]*url=["']([^"']+)["']/i) || [])[1],
    (itemXml.match(/<media:thumbnail\b[^>]*url=["']([^"']+)["']/i) || [])[1],
    (itemXml.match(/<enclosure\b[^>]*type=["']image\/[^"']*["'][^>]*url=["']([^"']+)["']/i) || [])[1],
    (itemXml.match(/<enclosure\b[^>]*url=["']([^"']+)["'][^>]*type=["']image\/[^"']*["']/i) || [])[1],
    (itemXml.match(/<img\b[^>]*src=["']([^"']+)["']/i) || [])[1]
  ];
  for (const raw of candidates) {
    const resolved = resolveUrl(raw, feedUrl);
    if (resolved) return resolved;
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
      const feedText = stripHtml(rawDesc);
      const feedImage = extractImageFromFeedItem(itemXml, feedUrl);

      const pubDate = decodeEntities(
        (itemXml.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1] ||
        (itemXml.match(/<published\b[^>]*>([\s\S]*?)<\/published>/i) || [])[1] ||
        (itemXml.match(/<updated\b[^>]*>([\s\S]*?)<\/updated>/i) || [])[1] ||
        (itemXml.match(/<dc:date\b[^>]*>([\s\S]*?)<\/dc:date>/i) || [])[1] ||
        ''
      );

      return { title, link, feedText, feedImage, pubDate };
    })
    .filter((x) => x.title && x.link);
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

    const ogImageMatch =
      html.match(/<meta\b[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i) ||
      html.match(/<meta\b[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i) ||
      html.match(/<meta\b[^>]*name=["']twitter:image["'][^>]*content=["']([^"']+)["']/i);
    const image = resolveUrl(ogImageMatch?.[1] || '', articleUrl);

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
      if (/(cookie|abunə ol|bizi izləyin|bütün hüquqlar qorunur|all rights reserved|subscribe|native ad)/i.test(text)) continue;

      const key = text.toLowerCase();
      if (seenParas.has(key)) continue;
      seenParas.add(key);
      paragraphs.push(text);
    }

    return { fullBody: paragraphs.join('\n'), image };
  } catch {
    return { fullBody: '', image: '' };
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

// Mövcud articles/<gün>/news.json fayllarından tarix aralığına uyğun məqalələri oxuyur
function loadExistingArticlesFromFolders(allowedDayKeys) {
  const result = [];
  if (!fs.existsSync(ARTICLES_DIR)) return result;

  const entries = fs.readdirSync(ARTICLES_DIR, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const newsJsonPath = path.join(ARTICLES_DIR, entry.name, 'news.json');
    const data = readJsonSafe(newsJsonPath, null);
    if (!data || typeof data !== 'object') continue;

    if (data.categories && typeof data.categories === 'object') {
      for (const list of Object.values(data.categories)) {
        if (!Array.isArray(list)) continue;
        for (const art of list) {
          if (art && art.title && isAllowedDate(art.publishedAt || art.date, allowedDayKeys)) {
            result.push(art);
          }
        }
      }
    }
  }
  return result;
}

function removeAdminInboxIfExists() {
  try {
    if (fs.existsSync(ADMIN_INBOX_PATH)) {
      fs.unlinkSync(ADMIN_INBOX_PATH);
      console.log(`[CLEANUP] Köhnə "${ADMIN_INBOX_PATH}" silindi.`);
    }
  } catch (err) {
    console.warn(`[WARN] admin-inbox.json silinə bilmədi: ${err.message}`);
  }
}

function buildGroupedByDay(articles, allowedDayKeys) {
  const dayMap = new Map();

  for (const art of articles) {
    const ts = parseTimestamp(art.publishedAt || art.date);
    const dayKey = ts ? getDayKey(ts) : '';
    if (!dayKey || !allowedDayKeys.has(dayKey)) continue;

    if (!dayMap.has(dayKey)) {
      dayMap.set(dayKey, { dayKey, dayLabel: formatAzDayLabel(dayKey), categories: {} });
    }
    const group = dayMap.get(dayKey);
    const cat = decodeEntities(art.category || 'Top Stories') || 'Top Stories';
    if (!group.categories[cat]) group.categories[cat] = [];
    if (group.categories[cat].length < MAX_PER_DAY_CATEGORY) {
      group.categories[cat].push(art);
    }
  }

  return [...dayMap.values()].sort((a, b) => b.dayKey.localeCompare(a.dayKey));
}

// Hər gün qovluğunun içində həm news.json, həm də kateqoriya JSON-ları açır
function saveDayFolderFiles(dayGroup) {
  const dayFolder = path.join(ARTICLES_DIR, dayGroup.dayLabel);
  fs.mkdirSync(dayFolder, { recursive: true });

  let totalCount = 0;
  for (const [catName, list] of Object.entries(dayGroup.categories)) {
    totalCount += list.length;
    const catFilePath = path.join(dayFolder, `${slugifyCategory(catName)}.json`);
    fs.writeFileSync(
      catFilePath,
      `${JSON.stringify({
        date: dayGroup.dayKey,
        dayLabel: dayGroup.dayLabel,
        category: catName,
        updatedAt: new Date().toISOString(),
        count: list.length,
        articles: list
      }, null, 2)}\n`,
      'utf8'
    );
  }

  const newsJsonPath = path.join(dayFolder, 'news.json');
  const payload = {
    date: dayGroup.dayKey,
    dayLabel: dayGroup.dayLabel,
    updatedAt: new Date().toISOString(),
    count: totalCount,
    categories: dayGroup.categories
  };

  fs.writeFileSync(newsJsonPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`[FOLDER JSON] ${totalCount} məqalə "${newsJsonPath}" və kateqoriya fayllarına yazıldı.`);
}

function generateDynamicSitemap(allArticles) {
  const todayIso = new Date().toISOString().split('T')[0];
  const urlMap = new Map();

  urlMap.set(`${SITE_BASE_URL}/`, {
    lastmod: todayIso,
    changefreq: 'daily',
    priority: '1.0'
  });

  for (const art of allArticles) {
    const cleanSlug = String(art.slug || slugifyTitle(art.title, art.id)).replace(/\.html$/i, '');
    if (!cleanSlug) continue;

    const lastMod = (art.publishedAt || new Date().toISOString()).split('T')[0];
    const dynamicLoc = `${SITE_BASE_URL}/article.html?slug=${encodeURIComponent(cleanSlug)}`;

    urlMap.set(dynamicLoc, {
      lastmod: lastMod,
      changefreq: 'weekly',
      priority: '0.8'
    });
  }

  const urlsXml = [...urlMap.entries()].map(([loc, meta]) =>
    `  <url>\n    <loc>${escHtml(loc)}</loc>\n    <lastmod>${escHtml(meta.lastmod)}</lastmod>\n    <changefreq>${meta.changefreq}</changefreq>\n    <priority>${meta.priority}</priority>\n  </url>`
  );

  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlsXml.join('\n')}\n</urlset>\n`;
  fs.writeFileSync(SITEMAP_PATH, sitemapXml, 'utf8');

  const robotsTxt = `User-agent: *\nAllow: /\n\nSitemap: ${SITE_BASE_URL}/sitemap.xml\n`;
  fs.writeFileSync(ROBOTS_PATH, robotsTxt, 'utf8');

  console.log(`Generated dynamic sitemap.xml (${urlMap.size} total links) and robots.txt`);
}

async function run() {
  removeAdminInboxIfExists();

  const allowedDayKeys = getAllowedDayKeys();
  const allowedLabels = [...allowedDayKeys].sort().map(formatAzDayLabel);
  console.log(`[RANGE] Tarix aralığı: ${allowedLabels.join(', ')} (Hər kateqoriya max ${MAX_PER_DAY_CATEGORY})`);

  const sites = readJsonSafe(SITES_PATH, []);
  const existingArticles = loadExistingArticlesFromFolders(allowedDayKeys);

  const bucketCounts = new Map();
  const seenLinks = new Set();
  const seenTitles = new Set();

  for (const a of existingArticles) {
    const dk = getDayKey(parseTimestamp(a.publishedAt || a.date));
    const cat = decodeEntities(a.category || 'Top Stories') || 'Top Stories';
    const bKey = `${dk}__${cat.toLowerCase()}`;
    bucketCounts.set(bKey, (bucketCounts.get(bKey) || 0) + 1);
    if (a.url) seenLinks.add(String(a.url).trim());
    if (a.title) seenTitles.add(String(a.title).trim().toLowerCase());
  }

  const collectedArticles = [...existingArticles];
  let addedCount = 0;

  for (const site of sites) {
    if (!site || site.enabled === false || !site.rss) continue;

    const categoryLabel = decodeEntities(site.category || 'Top Stories');

    try {
      const xml = await fetchTextWithTimeout(site.rss, 15000);
      const recentItems = parseFeedItems(xml, site.rss)
        .filter((item) => isAllowedDate(item.pubDate, allowedDayKeys))
        .slice(0, MAX_ITEMS_PER_SITE);

      for (const item of recentItems) {
        const dayKey = getDayKey(parseTimestamp(item.pubDate));
        const bKey = `${dayKey}__${categoryLabel.toLowerCase()}`;
        const currentCount = bucketCounts.get(bKey) || 0;

        if (currentCount >= MAX_PER_DAY_CATEGORY) continue;

        const normTitle = item.title.toLowerCase();
        if (seenLinks.has(item.link) || seenTitles.has(normTitle)) continue;

        const apiData = await enrichWithRenderApi(item.link);
        const rawDate = apiData?.head?.published_time || item.pubDate;
        if (!isAllowedDate(rawDate, allowedDayKeys)) continue;

        const direct = await extractDirectFromWebpage(item.link);
        const apiBody = decodeEntities(apiData?.deep_data?.pageContent || '');
        const directBody = decodeEntities(direct.fullBody || '');
        const feedFallback = decodeEntities(item.feedText || '');

        let rawBody = '';
        if (apiBody.length >= directBody.length && apiBody.length > 0) {
          rawBody = apiBody;
        } else if (directBody.length > 0) {
          rawBody = directBody;
        } else {
          rawBody = feedFallback || `${item.title} — ${site.name}`;
        }

        rawBody = normalizeNewlines(stripEmojis(rawBody));
        const finalTitle = decodeEntities(apiData?.name || item.title);
        if (finalTitle.length < 5 || rawBody.trim().length <= 50) continue;

        const image =
          resolveUrl(apiData?.head?.image || apiData?.deep_data?.image || '', item.link) ||
          direct.image ||
          item.feedImage ||
          '';

        seenLinks.add(item.link);
        seenTitles.add(normTitle);
        seenTitles.add(finalTitle.toLowerCase());
        bucketCounts.set(bKey, currentCount + 1);

        const itemTs = parseTimestamp(rawDate);
        const id = `art-${itemTs}-${Math.random().toString(36).slice(2, 6)}`;

        collectedArticles.push({
          id,
          slug: slugifyTitle(finalTitle, id),
          sourceName: site.name,
          title: finalTitle,
          category: categoryLabel,
          url: item.link,
          image,
          date: formatDate(rawDate),
          publishedAt: new Date(itemTs).toISOString(),
          body: rawBody
        });
        addedCount++;
      }

      console.log(`[OK] ${site.name} (${categoryLabel})`);
    } catch (err) {
      console.warn(`[WARN] ${site.name}: ${err.message}`);
    }
  }

  const sortedArticles = collectedArticles.sort(
    (a, b) => parseTimestamp(b.publishedAt || b.date) - parseTimestamp(a.publishedAt || a.date)
  );

  const dayGroups = buildGroupedByDay(sortedArticles, allowedDayKeys);
  for (const group of dayGroups) {
    saveDayFolderFiles(group);
  }

  const customArticles = readJsonSafe(CUSTOM_ARTICLES_PATH, [])
    .filter((a) => a && a.title)
    .map((a) => {
      const id = a.id || `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const cleanTitle = decodeEntities(a.title || '');
      const cleanSlug = String(a.slug || slugifyTitle(cleanTitle, id)).replace(/\.html$/i, '');
      const { summary: _removedSummary, ...rest } = a;
      return {
        ...rest,
        id,
        title: cleanTitle,
        body: decodeEntities(a.body || ''),
        slug: cleanSlug,
        category: a.category || 'Top Stories',
        date: a.date || formatDate(),
        publishedAt: a.publishedAt || new Date().toISOString()
      };
    });

  generateDynamicSitemap([...customArticles, ...sortedArticles]);
  console.log(`Added ${addedCount} new articles. Total day folders updated: ${dayGroups.length}`);
}

run();

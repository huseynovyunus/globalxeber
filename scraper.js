const fs = require('fs');
const path = require('path');

const ROOT_DIR = process.cwd();
const SITES_PATH = path.join(ROOT_DIR, 'sites.json');
const ADMIN_INBOX_PATH = path.join(ROOT_DIR, 'admin-inbox.json');
const ARTICLES_DIR = path.join(ROOT_DIR, 'articles');
const WEEKS_DIR = path.join(ARTICLES_DIR, 'weeks');
const SINGLE_NEWS_JSON_PATH = path.join(ARTICLES_DIR, 'news.json');
const CUSTOM_ARTICLES_PATH = path.join(ROOT_DIR, 'custom-articles.json');
const SITEMAP_PATH = path.join(ROOT_DIR, 'sitemap.xml');
const ROBOTS_PATH = path.join(ROOT_DIR, 'robots.txt');

const SITE_BASE_URL = (process.env.SITE_BASE_URL || 'https://24newsglobal.com').replace(/\/+$/, '');
const SCRAPER_API_URL = (process.env.SCRAPER_API_URL || '').replace(/\/+$/, '');
const ADMIN_TEST_SECRET = (process.env.ADMIN_TEST_SECRET || '').trim();

const TIMEZONE = (process.env.TIMEZONE || 'Asia/Baku').trim();
const MAX_ITEMS_PER_SITE = Number(process.env.MAX_ITEMS_PER_SITE || 300);
const MAX_PER_DAY_CATEGORY = Number(process.env.MAX_PER_DAY_CATEGORY || 200);
const ENRICH_CONCURRENCY = Number(process.env.ENRICH_CONCURRENCY || 4);
const STRICT_API_DATE = String(process.env.STRICT_API_DATE || 'false').toLowerCase() === 'true';

// 28 gün = 672 saat; maksimum 5 həftəlik fayl (1.json .. 5.json)
const MAX_AGE_HOURS = Number(process.env.MAX_AGE_HOURS || 672);
const MAX_WEEK_FILES = Number(process.env.MAX_WEEK_FILES || 5);

// 15 dekabr 2026-dan bu günə kimi.
const BACKFILL_START_DATE = (process.env.BACKFILL_START_DATE ?? '2026-12-15').trim();
const DAY_OFFSET = Number(process.env.DAY_OFFSET ?? 0);
const PRUNE_OLDER_THAN_START = String(process.env.PRUNE_OLDER_THAN_START ?? 'false').toLowerCase() === 'true';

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

function upgradeImageQuality(url = '') {
  return String(url || '').replace(
    /(ichef\.bbci\.co\.uk\/(?:ace\/standard|news)\/)(?:240|320|480)\//i,
    '$1800/'
  );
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
  const timer = setTimeout(() => controller.abort(), 20000);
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
      if (text.length < 20) continue;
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

function writeFileAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function getWeekKey(dateInput) {
  const ts = parseTimestamp(dateInput) || Date.now();
  const d = new Date(ts);
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function loadExistingArticles() {
  const data = readJsonSafe(SINGLE_NEWS_JSON_PATH, null);
  if (!data) return [];
  if (Array.isArray(data)) return data.filter((a) => a && a.title);
  if (Array.isArray(data.articles)) return data.articles.filter((a) => a && a.title);
  return [];
}

function loadExistingFromWeeklyOrNews() {
  if (fs.existsSync(WEEKS_DIR)) {
    const numFiles = fs.readdirSync(WEEKS_DIR)
      .filter((f) => /^[1-9]\d*\.json$/i.test(f))
      .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));

    if (numFiles.length > 0) {
      const merged = [];
      for (const f of numFiles) {
        const data = readJsonSafe(path.join(WEEKS_DIR, f), { articles: [] });
        if (Array.isArray(data.articles)) merged.push(...data.articles);
      }
      return merged;
    }
  }
  return loadExistingArticles();
}

function saveAndRotateNumberedWeeks(allArticles) {
  fs.mkdirSync(WEEKS_DIR, { recursive: true });
  const cutoffMs = Date.now() - MAX_AGE_HOURS * 60 * 60 * 1000;

  let prunedCount = 0;
  const uniqueMap = new Map();

  for (const art of allArticles) {
    if (!art || !art.title) continue;
    const ts = parseTimestamp(art.publishedAt || art.date);
    if (ts && ts < cutoffMs) {
      prunedCount++;
      continue;
    }
    const key = art.id || art.url || art.slug || art.title;
    if (!uniqueMap.has(key)) uniqueMap.set(key, art);
  }

  if (prunedCount > 0) {
    console.log(`[PRUNE] ${MAX_AGE_HOURS} saatdan (28 gündən) köhnə ${prunedCount} məqalə silindi.`);
  }

  const grouped = new Map();
  for (const art of uniqueMap.values()) {
    const wk = getWeekKey(art.publishedAt || art.date);
    if (!grouped.has(wk)) grouped.set(wk, []);
    grouped.get(wk).push(art);
  }

  const sortedWeekKeys = [...grouped.keys()].sort();

  while (sortedWeekKeys.length > MAX_WEEK_FILES) {
    const droppedWeek = sortedWeekKeys.shift();
    console.log(`[ROTATE] Maksimum ${MAX_WEEK_FILES} fayl limiti: ${droppedWeek} həftəsi çıxarıldı.`);
  }

  const oldFiles = fs.readdirSync(WEEKS_DIR).filter((f) => /^[1-9]\d*\.json$/i.test(f));
  for (const f of oldFiles) {
    fs.unlinkSync(path.join(WEEKS_DIR, f));
  }

  const activeArticles = [];
  sortedWeekKeys.forEach((wk, idx) => {
    const fileNumber = idx + 1;
    const items = grouped.get(wk).sort(
      (a, b) => parseTimestamp(b.publishedAt || b.date) - parseTimestamp(a.publishedAt || a.date)
    );
    const filePath = path.join(WEEKS_DIR, `${fileNumber}.json`);
    writeFileAtomic(filePath, `${JSON.stringify({
      index: fileNumber,
      week: wk,
      updatedAt: new Date().toISOString(),
      count: items.length,
      articles: items
    }, null, 2)}\n`);
    activeArticles.push(...items);
  });

  console.log(`[WEEKS] Qovluqda ${sortedWeekKeys.length} aktiv fayl var (1.json–${sortedWeekKeys.length || 1}.json).`);
  return activeArticles.sort(
    (a, b) => parseTimestamp(b.publishedAt || b.date) - parseTimestamp(a.publishedAt || a.date)
  );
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

function saveSingleNewsJson(articles) {
  fs.mkdirSync(ARTICLES_DIR, { recursive: true });

  const payload = {
    updatedAt: new Date().toISOString(),
    count: articles.length,
    articles
  };

  writeFileAtomic(SINGLE_NEWS_JSON_PATH, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`[SINGLE JSON] ${articles.length} məqalə "${SINGLE_NEWS_JSON_PATH}" faylına yazıldı.`);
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

    const lastMod = (art.updatedAt || art.publishedAt || new Date().toISOString()).split('T')[0];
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
  writeFileAtomic(SITEMAP_PATH, sitemapXml);

  const robotsTxt = `User-agent: *\nAllow: /\n\nSitemap: ${SITE_BASE_URL}/sitemap.xml\n`;
  writeFileAtomic(ROBOTS_PATH, robotsTxt);

  console.log(`Generated dynamic sitemap.xml (${urlMap.size} total links) and robots.txt`);
}

async function mapWithConcurrency(items, concurrency, fn) {
  const results = [];
  let index = 0;

  async function worker() {
    while (index < items.length) {
      const current = index++;
      results[current] = await fn(items[current], current);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, worker);
  await Promise.all(workers);
  return results;
}

async function run() {
  removeAdminInboxIfExists();

  const allowedDayKeys = getAllowedDayKeys();
  const sortedAllowedDays = [...allowedDayKeys].sort();
  const minAllowedDay = sortedAllowedDays[0] || '';
  console.log(`[RANGE] Tarix aralığı: ${sortedAllowedDays.join(', ')} (Hər gün/kateqoriya max ${MAX_PER_DAY_CATEGORY})`);

  const sites = readJsonSafe(SITES_PATH, []);
  const rawExistingArticles = loadExistingFromWeeklyOrNews();

  let prunedCount = 0;
  const existingArticles = PRUNE_OLDER_THAN_START && minAllowedDay
    ? rawExistingArticles.filter((a) => {
        const dk = getDayKey(parseTimestamp(a.publishedAt || a.date));
        const keep = !dk || dk >= minAllowedDay;
        if (!keep) prunedCount++;
        return keep;
      })
    : rawExistingArticles;

  if (prunedCount > 0) {
    console.log(`[PRUNE] ${minAllowedDay} tarixindən əvvəlki ${prunedCount} köhnə məqalə silindi.`);
  }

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
  const stats = {
    added: 0,
    skippedLimit: 0,
    skippedDate: 0,
    skippedApiDate: 0,
    skippedDup: 0,
    skippedShort: 0,
    warnings: 0
  };

  for (const site of sites) {
    if (!site || site.enabled === false || !site.rss) continue;

    const categoryLabel = decodeEntities(site.category || 'Top Stories');

    try {
      const xml = await fetchTextWithTimeout(site.rss, 15000);
      const allFeedItems = parseFeedItems(xml, site.rss);

      const perDay = {};
      for (const it of allFeedItems) {
        const k = getDayKey(parseTimestamp(it.pubDate)) || 'NO_DATE';
        perDay[k] = (perDay[k] || 0) + 1;
      }
      console.log(`[DAYS] ${site.name}:`, perDay);

      const sortedFeedItems = [...allFeedItems].sort(
        (a, b) => parseTimestamp(b.pubDate) - parseTimestamp(a.pubDate)
      );

      const recentItems = sortedFeedItems
        .filter((item) => isAllowedDate(item.pubDate, allowedDayKeys))
        .slice(0, MAX_ITEMS_PER_SITE);

      console.log(`[FEED] ${site.name}: ${allFeedItems.length} toplam, ${recentItems.length} tarixə uyğun.`);

      const candidates = [];
      for (const item of recentItems) {
        const dayKey = getDayKey(parseTimestamp(item.pubDate));
        const bKey = `${dayKey}__${categoryLabel.toLowerCase()}`;
        const currentCount = bucketCounts.get(bKey) || 0;

        if (currentCount >= MAX_PER_DAY_CATEGORY) {
          stats.skippedLimit++;
          continue;
        }

        const normTitle = item.title.toLowerCase();
        if (seenLinks.has(item.link) || seenTitles.has(normTitle)) {
          stats.skippedDup++;
          continue;
        }

        seenLinks.add(item.link);
        seenTitles.add(normTitle);
        candidates.push({ item, dayKey, bKey });
      }

      const enriched = await mapWithConcurrency(candidates, ENRICH_CONCURRENCY, async ({ item, dayKey, bKey }) => {
        const apiData = await enrichWithRenderApi(item.link);
        const apiDate = apiData?.head?.published_time;
        const apiTs = parseTimestamp(apiDate);

        let rawDate = item.pubDate;
        if (apiTs && isAllowedDate(apiTs, allowedDayKeys)) {
          rawDate = apiDate;
        } else if (apiTs && STRICT_API_DATE) {
          stats.skippedApiDate++;
          return null;
        }

        if (!isAllowedDate(rawDate, allowedDayKeys)) {
          stats.skippedDate++;
          return null;
        }

        const apiBody = decodeEntities(apiData?.deep_data?.pageContent || '');
        const apiImage = resolveUrl(apiData?.head?.image || apiData?.deep_data?.image || '', item.link);
        const isBrandedBbc = (u) => /bbci\.co\.uk/i.test(u || '') && /(branded|logo|watermark|bbc_news)/i.test(u || '');
        const isBbc = /bbc\.(co\.uk|com)/i.test(item.link || '');

        let direct = { fullBody: '', image: '' };
        if (apiBody.length < 200 || (isBbc && (!apiImage || isBrandedBbc(apiImage)))) {
          direct = await extractDirectFromWebpage(item.link);
        }

        const directBody = decodeEntities(direct.fullBody || '');
        const feedFallback = decodeEntities(item.feedText || '');

        let rawBody = '';
        if (apiBody.length >= directBody.length && apiBody.length >= 80) {
          rawBody = apiBody;
        } else if (directBody.length >= 80) {
          rawBody = directBody;
        } else if (feedFallback.length > 0) {
          rawBody = feedFallback;
        } else {
          rawBody = apiBody || directBody || `${item.title} — ${site.name}`;
        }

        rawBody = normalizeNewlines(stripEmojis(rawBody));
        const finalTitle = decodeEntities(apiData?.name || item.title);

        if (finalTitle.length < 5 || rawBody.trim().length <= 15) {
          stats.skippedShort++;
          return null;
        }

        const rawPickedImage =
          (direct.image && !isBrandedBbc(direct.image) ? direct.image : '') ||
          (apiImage && !isBrandedBbc(apiImage) ? apiImage : '') ||
          (item.feedImage && !isBrandedBbc(item.feedImage) ? item.feedImage : '') ||
          apiImage ||
          item.feedImage ||
          '';

        const image = upgradeImageQuality(rawPickedImage);

        seenTitles.add(finalTitle.toLowerCase());
        const itemTs = parseTimestamp(rawDate) || Date.now();
        const id = `art-${itemTs}-${Math.random().toString(36).slice(2, 6)}`;

        return {
          dayKey: getDayKey(itemTs) || dayKey,
          bKey: `${getDayKey(itemTs) || dayKey}__${categoryLabel.toLowerCase()}`,
          article: {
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
          }
        };
      });

      for (const entry of enriched) {
        if (!entry) continue;
        const currentCount = bucketCounts.get(entry.bKey) || 0;
        if (currentCount >= MAX_PER_DAY_CATEGORY) {
          stats.skippedLimit++;
          continue;
        }
        bucketCounts.set(entry.bKey, currentCount + 1);
        collectedArticles.push(entry.article);
        stats.added++;
      }

      console.log(`[OK] ${site.name} (${categoryLabel})`);
    } catch (err) {
      stats.warnings++;
      console.warn(`[WARN] ${site.name}: ${err.message}`);
    }
  }

  const sortedArticles = collectedArticles.sort(
    (a, b) => parseTimestamp(b.publishedAt || b.date) - parseTimestamp(a.publishedAt || a.date)
  );

  const activeArticles = saveAndRotateNumberedWeeks(sortedArticles);
  saveSingleNewsJson(activeArticles);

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

  generateDynamicSitemap([...customArticles, ...activeArticles]);
  console.log(
    `Added ${stats.added} new articles (skippedLimit=${stats.skippedLimit}, skippedDate=${stats.skippedDate}, skippedApiDate=${stats.skippedApiDate}, skippedDup=${stats.skippedDup}, skippedShort=${stats.skippedShort}, warnings=${stats.warnings}). Total active: ${activeArticles.length}`
  );
}

run();

const fs = require('fs');
const path = require('path');

const ROOT_DIR = process.cwd();
const SITES_PATH = path.join(ROOT_DIR, 'sites.json');
const ADMIN_INBOX_PATH = path.join(ROOT_DIR, 'admin-inbox.json');
const ARTICLES_DIR = path.join(ROOT_DIR, 'articles'); // Hər məqalə üçün ayrı JSON qovluğu
const CUSTOM_ARTICLES_PATH = path.join(ROOT_DIR, 'custom-articles.json');
const SITEMAP_PATH = path.join(ROOT_DIR, 'sitemap.xml');
const ROBOTS_PATH = path.join(ROOT_DIR, 'robots.txt');

const SITE_BASE_URL = (process.env.SITE_BASE_URL || 'https://24newsglobal.com').replace(/\/+$/, '');
const SCRAPER_API_URL = (process.env.SCRAPER_API_URL || '').replace(/\/+$/, '');
const ADMIN_INBOX_API_URL = (process.env.ADMIN_INBOX_API_URL || '').trim();
const ADMIN_TEST_SECRET = (process.env.ADMIN_TEST_SECRET || '').trim();

const TIMEZONE = (process.env.TIMEZONE || 'Asia/Baku').trim();
const MAX_ITEMS_PER_SITE = Number(process.env.MAX_ITEMS_PER_SITE || 50);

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

function normalizeNewlines(str = '') {
  return String(str)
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

// Yalnız gələcək tarix xətalarını bloklayır — köhnə məlumatlar silinmir
function isValidPastOrPresentDate(dateInput) {
  if (!dateInput) return true;
  const parsedMs = typeof dateInput === 'number' ? dateInput : Date.parse(dateInput);
  if (Number.isNaN(parsedMs)) return true;
  const maxFutureMs = Date.now() + 2 * 60 * 60 * 1000;
  return parsedMs <= maxFutureMs;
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

    return { fullBody: paragraphs.join('\n') };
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

function extractArticlesFromInbox(inboxData) {
  if (Array.isArray(inboxData)) return inboxData;
  if (!inboxData || typeof inboxData !== 'object') return [];
  if (Array.isArray(inboxData.articles)) return inboxData.articles;

  if (inboxData.fayl && typeof inboxData.fayl === 'object') {
    const items = [];
    for (const categoriesObj of Object.values(inboxData.fayl)) {
      if (!categoriesObj || typeof categoriesObj !== 'object') continue;
      for (const list of Object.values(categoriesObj)) {
        if (Array.isArray(list)) items.push(...list);
      }
    }
    return items;
  }

  return [];
}

// Bütün günləri qoruyaraq "fayl" -> "gün" -> "kateqoriya" strukturu yaradır
function buildGroupedFayl(articles) {
  const fayl = {};
  const dayGroups = new Map();

  for (const art of articles) {
    const ts = parseTimestamp(art.publishedAt || art.date);
    const dayKey = ts ? getDayKey(ts) : getDayKey(Date.now());

    if (!dayGroups.has(dayKey)) {
      dayGroups.set(dayKey, {});
    }
    const cat = decodeEntities(art.category || 'Top Stories') || 'Top Stories';
    const dayBucket = dayGroups.get(dayKey);
    if (!dayBucket[cat]) {
      dayBucket[cat] = [];
    }
    dayBucket[cat].push(art);
  }

  // Ən yeni günlər üstdə olsun
  const sortedDayKeys = [...dayGroups.keys()].sort((a, b) => b.localeCompare(a));
  let totalCount = 0;

  for (const dayKey of sortedDayKeys) {
    const dayLabel = formatAzDayLabel(dayKey);
    const categoriesObj = dayGroups.get(dayKey);
    fayl[dayLabel] = categoriesObj;
    for (const list of Object.values(categoriesObj)) {
      totalCount += list.length;
    }
  }

  return { fayl, totalCount, dayLabels: sortedDayKeys.map(formatAzDayLabel) };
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

// Hər bir məqaləni articles/ qovluğunda öz slug-ı ilə ayrı JSON faylı kimi saxlayır
function saveIndividualArticleJsons(articles) {
  fs.mkdirSync(ARTICLES_DIR, { recursive: true });
  let savedCount = 0;

  for (const art of articles) {
    const cleanSlug = String(art.slug || slugifyTitle(art.title, art.id)).replace(/\.html$/i, '');
    if (!cleanSlug) continue;

    const filePath = path.join(ARTICLES_DIR, `${cleanSlug}.json`);
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, `${JSON.stringify(art, null, 2)}\n`, 'utf8');
      savedCount++;
    }
  }

  console.log(`[ARTICLES] ${savedCount} yeni ayrı JSON faylı "${ARTICLES_DIR}" qovluğunda yaradıldı.`);
}

async function sendToAdminPanel(articles) {
  const { fayl, totalCount, dayLabels } = buildGroupedFayl(articles);

  const payload = {
    updatedAt: new Date().toISOString(),
    days: dayLabels,
    count: totalCount,
    fayl
  };

  fs.writeFileSync(ADMIN_INBOX_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`[ADMIN] ${totalCount} məqalə (${dayLabels.length} gün) "${ADMIN_INBOX_PATH}" faylına yazıldı.`);

  if (ADMIN_INBOX_API_URL) {
    try {
      const res = await fetch(ADMIN_INBOX_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        console.log(`[ADMIN API] Məlumatlar "${ADMIN_INBOX_API_URL}" ünvanına göndərildi.`);
      } else {
        console.warn(`[ADMIN API WARN] Cavab kodu: ${res.status}`);
      }
    } catch (err) {
      console.warn(`[ADMIN API WARN] Göndərilə bilmədi: ${err.message}`);
    }
  }
}

// Köhnə linkləri silmədən sitemap.xml-i yeniləyir
function generateDynamicSitemap(allArticles) {
  const todayIso = new Date().toISOString().split('T')[0];
  const urlMap = new Map();

  urlMap.set(`${SITE_BASE_URL}/`, {
    lastmod: todayIso,
    changefreq: 'daily',
    priority: '1.0'
  });

  // Mövcud sitemap.xml-dəki köhnə linkləri qoruyub saxla
  try {
    if (fs.existsSync(SITEMAP_PATH)) {
      const oldXml = fs.readFileSync(SITEMAP_PATH, 'utf8');
      const urlBlocks = [...oldXml.matchAll(/<url>([\s\S]*?)<\/url>/gi)];
      for (const b of urlBlocks) {
        const block = b[1] || '';
        const loc = decodeEntities((block.match(/<loc>([\s\S]*?)<\/loc>/i) || [])[1] || '');
        const lastmod = decodeEntities((block.match(/<lastmod>([\s\S]*?)<\/lastmod>/i) || [])[1] || todayIso);
        if (loc && loc.startsWith(SITE_BASE_URL)) {
          urlMap.set(loc, {
            lastmod,
            changefreq: 'weekly',
            priority: loc === `${SITE_BASE_URL}/` ? '1.0' : '0.8'
          });
        }
      }
    }
  } catch {}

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
  const nowMs = Date.now();

  const sites = readJsonSafe(SITES_PATH, []);
  const existingInbox = readJsonSafe(ADMIN_INBOX_PATH, {});
  // Köhnə məlumatlar silinmir — hamısı saxlanılır
  const existingArticles = extractArticlesFromInbox(existingInbox).filter((art) => art && art.title);

  const seenLinks = new Set(
    existingArticles.map((a) => String(a.url || a.link || '').trim()).filter(Boolean)
  );
  const seenTitles = new Set(
    existingArticles.map((a) => String(a.title || '').trim().toLowerCase()).filter(Boolean)
  );

  const collectedArticles = [...existingArticles];
  let addedCount = 0;

  for (const site of sites) {
    if (!site || site.enabled === false || !site.rss) continue;

    const categoryLabel = decodeEntities(site.category || 'Top Stories');

    try {
      const xml = await fetchTextWithTimeout(site.rss, 15000);
      const recentItems = parseFeedItems(xml, site.rss)
        .filter((item) => isValidPastOrPresentDate(item.pubDate))
        .slice(0, MAX_ITEMS_PER_SITE);

      for (let idx = 0; idx < recentItems.length; idx++) {
        const item = recentItems[idx];
        const normTitle = item.title.toLowerCase();
        if (seenLinks.has(item.link) || seenTitles.has(normTitle)) continue;

        const apiData = await enrichWithRenderApi(item.link);
        const rawDate = apiData?.head?.published_time || item.pubDate;
        if (!isValidPastOrPresentDate(rawDate)) continue;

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

        seenLinks.add(item.link);
        seenTitles.add(normTitle);
        seenTitles.add(finalTitle.toLowerCase());

        const itemTs = parseTimestamp(rawDate) || (nowMs - idx * 1000);
        const id = `art-${itemTs}-${Math.random().toString(36).slice(2, 6)}`;

        collectedArticles.push({
          id,
          slug: slugifyTitle(finalTitle, id),
          sourceName: site.name,
          title: finalTitle,
          category: categoryLabel,
          url: item.link,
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

  // Hər məqalə üçün articles/<slug>.json faylı yarat
  saveIndividualArticleJsons(sortedArticles);

  // Ümumi admin-inbox.json faylını yenilə (köhnələr silinmədən)
  await sendToAdminPanel(sortedArticles);

  const customArticles = readJsonSafe(CUSTOM_ARTICLES_PATH, [])
    .filter((a) => a && a.title)
    .map((a) => {
      const id = a.id || `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const cleanTitle = decodeEntities(a.title || '');
      const cleanSlug = String(a.slug || slugifyTitle(cleanTitle, id)).replace(/\.html$/i, '');
      const { summary: _removedSummary, image: _removedImg, images: _removedImgs, ...rest } = a;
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

  saveIndividualArticleJsons(customArticles);
  generateDynamicSitemap([...customArticles, ...sortedArticles]);
  console.log(`Added ${addedCount} new articles. Total kept in JSON: ${sortedArticles.length}`);
}

run();

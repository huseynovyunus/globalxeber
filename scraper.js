const fs = require('fs');
const path = require('path');

const ROOT_DIR = process.cwd();
const SITES_PATH = path.join(ROOT_DIR, 'sites.json');
const ARTICLES_PATH = path.join(ROOT_DIR, 'articles.json');

// Render-dəki API ünvanın (varsa)
const SCRAPER_API_URL = (process.env.SCRAPER_API_URL || '').replace(/\/+$/, '');
const ADMIN_TEST_SECRET = (process.env.ADMIN_TEST_SECRET || '').trim();

// Son 7 gün (1 həftə) ərzində olan məlumatlar üçün tənzimləmələr
const MAX_AGE_DAYS = 7;
const MAX_AGE_MS = MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
const MAX_ITEMS_PER_SITE = 20;
const MAX_TOTAL_ARTICLES = 250;

const BOT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'az,tr,en-US,en;q=0.9'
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

function resolveUrl(rawUrl, baseUrl) {
  const clean = decodeEntities(rawUrl || '').replace(/\\/g, '/').trim();
  if (!clean || clean.startsWith('data:')) return '';
  try {
    const u = new URL(clean, baseUrl);
    return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : '';
  } catch {
    return '';
  }
}

function isJunkImage(url = '') {
  const low = url.toLowerCase();
  if (low.includes('/wp-content/uploads/')) {
    if (/-\d{2,3}x\d{2,3}\.(jpg|jpeg|png|webp)/i.test(low)) return true;
    return false;
  }

  const badWords = [
    'logo', 'favicon', 'avatar', 'spinner', 'loader',
    'placeholder', 'nophoto', 'no-photo', '1x1', 'pixel',
    'doubleclick', 'sprite', '.svg', 'icon', 'badge', 'button',
    'author', 'profile', 'share', 'social', 'ad-banner', 'promo'
  ];
  if (badWords.some((k) => low.includes(k))) return true;

  const smallDimMatch = low.match(/[?&](?:w|width|h|height)=(\d{1,2}|1[0-4]\d)(?:&|$)/);
  if (smallDimMatch) return true;

  return false;
}

function extractImageFromItem(itemXml = '', baseUrl = '') {
  const patterns = [
    /<media:content[^>]+url=["']([^"']+)["']/i,
    /<media:thumbnail[^>]+url=["']([^"']+)["']/i,
    /<enclosure[^>]+url=["']([^"']+)["'][^>]*type=["']image\//i,
    /<enclosure[^>]+url=["']([^"']+)["']/i,
    /<img[^>]+src=["']([^"']+)["']/i
  ];
  for (const re of patterns) {
    const m = itemXml.match(re);
    if (m && m[1]) {
      const full = resolveUrl(m[1], baseUrl);
      if (full && !isJunkImage(full)) return full;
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

function isWithinLastWeek(dateStr, cutoffMs) {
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

function extractAllImageUrls(tagHtml = '', baseUrl = '') {
  const candidates = [];

  const attrMatches = [
    ...tagHtml.matchAll(/\b(?:src|data-src|data-lazy-src|data-original|data-hi-res-src)=["']([^"']+)["']/gi)
  ];
  for (const m of attrMatches) {
    if (m[1]) candidates.push(m[1]);
  }

  const srcsetMatches = [...tagHtml.matchAll(/\b(?:srcset|data-srcset)=["']([^"']+)["']/gi)];
  for (const sm of srcsetMatches) {
    const parts = sm[1]
      .split(',')
      .map((s) => s.trim().split(/\s+/)[0])
      .filter(Boolean);
    if (parts.length) {
      candidates.push(parts[parts.length - 1]);
    }
  }

  const valid = [];
  for (const raw of candidates) {
    const full = resolveUrl(raw, baseUrl);
    if (full && !isJunkImage(full)) {
      valid.push(full);
    }
  }
  return valid;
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
        const candidate = resolveUrl(m[1], articleUrl);
        if (candidate && !isJunkImage(candidate)) {
          thumbnail = candidate;
          break;
        }
      }
    }

    if (!thumbnail) {
      const ldMatches = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
      for (const lm of ldMatches) {
        const urlMatch = lm[1].match(/"(?:url|contentUrl|thumbnailUrl)"\s*:\s*"(https?:\/\/[^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"/i);
        if (urlMatch && urlMatch[1]) {
          const candidate = resolveUrl(urlMatch[1], articleUrl);
          if (candidate && !isJunkImage(candidate)) {
            thumbnail = candidate;
            break;
          }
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

    const inlineImages = [];
    const seenImgs = new Set();
    if (thumbnail) seenImgs.add(thumbnail);

    const mediaTags = [...contentScope.matchAll(/<(?:img|source)\b[^>]*>/gi)];
    for (const tag of mediaTags) {
      const urls = extractAllImageUrls(tag[0], articleUrl);
      for (const u of urls) {
        if (!seenImgs.has(u)) {
          seenImgs.add(u);
          inlineImages.push(u);
        }
        if (inlineImages.length >= 10) break;
      }
      if (inlineImages.length >= 10) break;
    }

    if (!thumbnail && inlineImages.length > 0) {
      thumbnail = inlineImages[0];
    }

    const seenParas = new Set();
    const paragraphs = [];
    const pMatches = [...contentScope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)];

    for (const pm of pMatches) {
      const text = stripHtml(pm[1]);
      if (text.length < 45) continue;
      if (/(cookie|abunə ol|bizi izləyin|bütün hüquqlar qorunur|all rights reserved|subscribe)/i.test(text)) continue;

      const key = text.toLowerCase();
      if (seenParas.has(key)) continue;
      seenParas.add(key);
      paragraphs.push(text);
      if (paragraphs.length >= 25) break;
    }

    const fullBody = paragraphs.join('\n\n');
    return { thumbnail, inlineImages, fullBody };
  } catch {
    return { thumbnail: '', inlineImages: [], fullBody: '' };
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

async function run() {
  const nowMs = Date.now();
  const weekCutoffMs = nowMs - MAX_AGE_MS;

  const sites = readJsonSafe(SITES_PATH, []);
  const existingArticles = readJsonSafe(ARTICLES_PATH, []).filter(
    (a) => isWithinLastWeek(a.publishedAt || a.date, weekCutoffMs) && a.image && (a.body || '').length > 250
  );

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
        .filter((item) => isWithinLastWeek(item.pubDate, weekCutoffMs))
        .slice(0, MAX_ITEMS_PER_SITE);

      for (let idx = 0; idx < recentItems.length; idx++) {
        const item = recentItems[idx];
        const normTitle = item.title.toLowerCase();
        if (seenLinks.has(item.link) || seenTitles.has(normTitle)) continue;

        seenLinks.add(item.link);
        seenTitles.add(normTitle);

        const apiData = await enrichWithRenderApi(item.link);
        const rawDate = apiData?.head?.published_time || item.pubDate;
        if (!isWithinLastWeek(rawDate, weekCutoffMs)) continue;

        let finalImage = apiData?.thumbnail_url || item.image || '';
        let finalBody = apiData?.deep_data?.pageContent || '';
        let inlineImages = [];

        if (!finalImage || finalBody.length < 300 || inlineImages.length === 0) {
          const direct = await extractDirectFromWebpage(item.link);
          if (!finalImage && direct.thumbnail) {
            finalImage = direct.thumbnail;
          }
          if (direct.fullBody && direct.fullBody.length > finalBody.length) {
            finalBody = direct.fullBody;
          }
          if (Array.isArray(direct.inlineImages) && direct.inlineImages.length > 0) {
            inlineImages = direct.inlineImages;
          }
        }

        if (!finalBody) {
          finalBody = item.summary || `${item.title} — ${site.name}`;
        }

        const finalTitle = apiData?.name || item.title;
        const finalSummary = (apiData?.description || item.summary || finalBody).slice(0, 240);
        const itemTs = parseTimestamp(rawDate) || (nowMs - idx * 1000);

        newlyCollected.push({
          id: `art-${itemTs}-${Math.random().toString(36).slice(2, 6)}`,
          sourceName: site.name,
          title: finalTitle,
          category: site.category || 'Top Stories',
          url: item.link,
          image: finalImage,
          images: inlineImages,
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
  console.log(`Added ${newlyCollected.length} full articles. Total: ${merged.length}`);
}

run();

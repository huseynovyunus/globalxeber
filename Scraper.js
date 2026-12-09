const fs = require('fs');
const path = require('path');

const ROOT_DIR = process.cwd();
const SITES_PATH = path.join(ROOT_DIR, 'sites.json');
const ARTICLES_PATH = path.join(ROOT_DIR, 'articles.json');

// Render-dəki API ünvanın (məs: https://senin-servisin.onrender.com)
const SCRAPER_API_URL = (process.env.SCRAPER_API_URL || '').replace(/\/+$/, '');
const ADMIN_TEST_SECRET = (process.env.ADMIN_TEST_SECRET || '').trim();

const MAX_ITEMS_PER_SITE = 5;
const MAX_TOTAL_ARTICLES = 60;

function decodeXml(str = '') {
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function stripHtml(html = '') {
  return decodeXml(html)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractImageFromItem(itemXml = '') {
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
      const url = decodeXml(m[1]);
      if (/^https?:\/\//i.test(url)) return url;
    }
  }
  return '';
}

function parseRssItems(xmlText = '') {
  const blocks = [...xmlText.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)];
  return blocks
    .map((b) => {
      const itemXml = b[1] || '';
      const title = stripHtml((itemXml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
      const link = decodeXml((itemXml.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i) || [])[1] || '');
      const rawDesc =
        (itemXml.match(/<content:encoded\b[^>]*>([\s\S]*?)<\/content:encoded>/i) || [])[1] ||
        (itemXml.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i) || [])[1] ||
        '';
      const summary = stripHtml(rawDesc);
      const pubDate = decodeXml((itemXml.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
      const image = extractImageFromItem(itemXml);
      return { title, link, summary, image, pubDate };
    })
    .filter((x) => x.title && x.link);
}

async function fetchRss(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NewsCollectorBot/1.0)' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

// Sənin Render API-inə sorğu göndərib tam məqalə və əsas şəkli çəkir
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

async function run() {
  const sites = readJsonSafe(SITES_PATH, []);
  const existingArticles = readJsonSafe(ARTICLES_PATH, []);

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
      const xml = await fetchRss(site.rss);
      const items = parseRssItems(xml).slice(0, MAX_ITEMS_PER_SITE);

      for (let idx = 0; idx < items.length; idx++) {
        const item = items[idx];
        const normTitle = item.title.toLowerCase();
        if (seenLinks.has(item.link) || seenTitles.has(normTitle)) continue;

        seenLinks.add(item.link);
        seenTitles.add(normTitle);

        // Əgər SCRAPER_API_URL verilibsə, Render API-indən tam mətn və HD şəkil al
        const apiData = await enrichWithRenderApi(item.link);

        const finalTitle = apiData?.name || item.title;
        const finalSummary = apiData?.description || item.summary;
        const finalBody = apiData?.deep_data?.pageContent || item.summary || `${finalTitle} — ${site.name}`;
        const finalImage = apiData?.thumbnail_url || item.image;
        const finalDate = formatDate(apiData?.head?.published_time || item.pubDate);

        const ts = Date.now() - idx * 1000;
        newlyCollected.push({
          id: `art-${ts}-${Math.random().toString(36).slice(2, 6)}`,
          sourceName: site.name,
          title: finalTitle,
          category: site.category || 'Top Stories',
          url: item.link,
          image: finalImage,
          date: finalDate,
          summary: finalSummary.slice(0, 220),
          body: finalBody
        });
      }

      console.log(`[OK] ${site.name}`);
    } catch (err) {
      console.warn(`[WARN] ${site.name}: ${err.message}`);
    }
  }

  const merged = [...newlyCollected, ...existingArticles].slice(0, MAX_TOTAL_ARTICLES);
  fs.writeFileSync(ARTICLES_PATH, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
  console.log(`Added ${newlyCollected.length} new items. Total: ${merged.length}`);
}

run();

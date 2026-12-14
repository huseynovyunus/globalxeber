const fs = require('fs');

const INPUT_FILE = 'articles.json';
const OUTPUT_FILE = 'articles_clean.json';
const MODEL = 'gemma2:2b';
const REDIS_KEY = 'news:articles:clean';

// Upstash və ya öz REST proxy URL-iniz (istəsəniz standart redis klient də qoya bilərik)
const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL;
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

async function saveToRedis(data) {
  if (!UPSTASH_URL || !UPSTASH_TOKEN) return;

  const res = await fetch(`${UPSTASH_URL}/set/${encodeURIComponent(REDIS_KEY)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${UPSTASH_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(JSON.stringify(data))
  });

  if (!res.ok) {
    throw new Error(`Redis xətası: ${res.status}`);
  }
}

function safeParseJson(rawText) {
  try {
    return JSON.parse(rawText);
  } catch {
    const cleaned = rawText
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    return JSON.parse(cleaned);
  }
}

async function rewriteArticle(title, body) {
  const prompt = `You are a senior news editor. Rewrite the news article in clear, natural, engaging English while keeping all facts, names, dates, and details accurate.
Fix abrupt colons or missing paragraph breaks.
Return ONLY valid JSON: {"title":"...","body":"..."} with no markdown.

Original Title: ${title}
Original Body: ${body}`;

  const response = await fetch('http://localhost:11434/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      prompt,
      format: 'json',
      stream: false,
      options: {
        temperature: 0.6,
        num_ctx: 4096
      }
    })
  });

  if (!response.ok) {
    throw new Error(`Ollama xətası: ${response.status}`);
  }

  const data = await response.json();
  return safeParseJson(data.response);
}

async function main() {
  if (!fs.existsSync(INPUT_FILE)) {
    console.error(`"${INPUT_FILE}" tapılmadı.`);
    return;
  }

  const articles = JSON.parse(fs.readFileSync(INPUT_FILE, 'utf8'));
  let results = fs.existsSync(OUTPUT_FILE)
    ? JSON.parse(fs.readFileSync(OUTPUT_FILE, 'utf8'))
    : [];

  const doneIds = new Set(results.map(a => a.id));
  console.log(`Cəmi: ${articles.length} | Hazır: ${results.length}`);

  for (let i = 0; i < articles.length; i++) {
    const item = articles[i];
    if (doneIds.has(item.id)) continue;

    if (!item.body || !item.body.trim()) {
      results.push(item);
      doneIds.add(item.id);
      fs.writeFileSync(OUTPUT_FILE, JSON.stringify(results, null, 2), 'utf8');
      continue;
    }

    const start = Date.now();
    console.log(`[${results.length + 1}/${articles.length}] ${item.title.slice(0, 50)}...`);

    try {
      const rewritten = await rewriteArticle(item.title, item.body);
      const updated = {
        ...item,
        title: String(rewritten.title || item.title).trim(),
        body: String(rewritten.body || item.body).trim(),
        isRewritten: true
      };

      results.push(updated);
      doneIds.add(item.id);

      fs.writeFileSync(OUTPUT_FILE, JSON.stringify(results, null, 2), 'utf8');
      await saveToRedis(results);

      const sec = ((Date.now() - start) / 1000).toFixed(1);
      console.log(`   -> OK (${sec}s) + Redis yeniləndi`);
    } catch (err) {
      console.error(`   -> Xəta (${item.id}): ${err.message}`);
    }
  }

  await saveToRedis(results);
  console.log('Bitdi!');
}

main();

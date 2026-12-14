const fs = require('fs');

const INPUT_FILE = 'articles.json';
const OUTPUT_FILE = 'articles_clean.json';
const MODEL = 'gemma2:2b';

async function rewriteArticle(title, body) {
  const prompt = `You are a senior news editor. Rewrite the following news article in clear, natural, engaging English so that it is 100% original and free of plagiarism while keeping all facts, names, dates, and medical/scientific details accurate.
Fix any abrupt colons or missing bullet-list gaps so the paragraphs flow smoothly.
Return ONLY a valid JSON object with two keys: "title" and "body". Use "\\n\\n" between paragraphs in "body". Do not add markdown code blocks or extra commentary.

Original Title: ${title}
Original Body: ${body}`;

  const response = await fetch('http://localhost:11434/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      prompt: prompt,
      format: 'json',
      stream: false,
      options: {
        temperature: 0.7,
        num_ctx: 4096
      }
    })
  });

  if (!response.ok) {
    throw new Error(`Ollama server xətası: ${response.status}`);
  }

  const data = await response.json();
  return JSON.parse(data.response);
}

async function main() {
  if (!fs.existsSync(INPUT_FILE)) {
    console.error(`Xəta: "${INPUT_FILE}" faylı tapılmadı!`);
    return;
  }

  const articles = JSON.parse(fs.readFileSync(INPUT_FILE, 'utf8'));
  let results = fs.existsSync(OUTPUT_FILE)
    ? JSON.parse(fs.readFileSync(OUTPUT_FILE, 'utf8'))
    : [];

  const doneIds = new Set(results.map(a => a.id));
  console.log(`Cəmi məqalə: ${articles.length} | Artıq hazır: ${results.length}`);

  for (let i = 0; i < articles.length; i++) {
    const item = articles[i];

    if (doneIds.has(item.id)) {
      continue;
    }

    if (!item.body || !item.body.trim()) {
      results.push(item);
      fs.writeFileSync(OUTPUT_FILE, JSON.stringify(results, null, 2), 'utf8');
      continue;
    }

    const startTime = Date.now();
    console.log(`[${results.length + 1}/${articles.length}] Yazılır: ${item.title.slice(0, 55)}...`);

    try {
      const rewritten = await rewriteArticle(item.title, item.body);
      const cleanTitle = String(rewritten.title || item.title).trim();
      const cleanBody = String(rewritten.body || item.body).trim();

      results.push({
        ...item,
        title: cleanTitle,
        body: cleanBody,
        isRewritten: true
      });

      fs.writeFileSync(OUTPUT_FILE, JSON.stringify(results, null, 2), 'utf8');

      const sec = ((Date.now() - startTime) / 1000).toFixed(1);
      console.log(`   -> Hazırdır (${sec} san)`);
    } catch (err) {
      console.error(`   -> Xəta (${item.id}):`, err.message);
    }
  }

  console.log(`\nTamamlandı! Bütün hazır məqalələr "${OUTPUT_FILE}" faylındadır.`);
}

main();

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const multer = require('multer');

const app = express();
const PORT = process.env.PORT || 3000;
const MAX_HERO_COUNT = 5;

const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'articles.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
if (!fs.existsSync(DB_FILE)) {
  fs.writeFileSync(DB_FILE, JSON.stringify([], null, 2), 'utf8');
}

app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use('/uploads', express.static(UPLOADS_DIR));

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
    const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif'].includes(ext) ? ext : '.jpg';
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e6)}${safeExt}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }
});

function readArticles() {
  try {
    const raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeArticles(items) {
  fs.writeFileSync(DB_FILE, JSON.stringify(items, null, 2), 'utf8');
}

function applyHeroLimit(list, targetId, wantsHero) {
  let updated = list.map((item, idx) => ({
    ...item,
    heroOrder: typeof item.heroOrder === 'number' ? item.heroOrder : idx + 1,
    isHeadline: item.id === targetId ? Boolean(wantsHero) : Boolean(item.isHeadline)
  }));

  if (wantsHero) {
    const target = updated.find((item) => item.id === targetId);
    if (target) target.heroOrder = Date.now();

    const heroes = updated.filter((item) => Boolean(item.isHeadline));
    if (heroes.length > MAX_HERO_COUNT) {
      heroes.sort((a, b) => (a.heroOrder || 0) - (b.heroOrder || 0));
      const demoteCount = heroes.length - MAX_HERO_COUNT;
      const demoteIds = new Set(heroes.slice(0, demoteCount).map((h) => h.id));
      updated = updated.map((item) =>
        demoteIds.has(item.id)
          ? { ...item, isHeadline: false, heroOrder: 0 }
          : item
      );
    }
  }

  return updated;
}

function sortArticles(list) {
  return [...list].sort((a, b) => Number(Boolean(b.isHeadline)) - Number(Boolean(a.isHeadline)));
}

app.get('/api/articles', (_req, res) => {
  res.json(sortArticles(readArticles()));
});

app.post('/api/articles', (req, res) => {
  const { title, category, date, media, body, isHeadline } = req.body || {};
  if (!String(title || '').trim() || !String(body || '').trim()) {
    return res.status(400).json({ error: 'Başlıq və mətn vacibdir' });
  }

  const newItem = {
    id: `art-${Date.now()}`,
    title: String(title).trim(),
    category: String(category || 'Gündəm').trim(),
    date: String(date || '').trim() || new Date().toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    }),
    media: String(media || '').trim(),
    body: String(body).trim(),
    isHeadline: Boolean(isHeadline),
    heroOrder: isHeadline ? Date.now() : 0
  };

  let list = readArticles();
  list.unshift(newItem);
  list = applyHeroLimit(list, newItem.id, newItem.isHeadline);
  writeArticles(list);

  res.status(201).json(sortArticles(list));
});

app.put('/api/articles/:id', (req, res) => {
  const { id } = req.params;
  const { title, category, date, media, body, isHeadline } = req.body || {};
  let list = readArticles();
  const exists = list.some((item) => item.id === id);
  if (!exists) {
    return res.status(404).json({ error: 'Yazı tapılmadı' });
  }

  list = list.map((item) =>
    item.id === id
      ? {
          ...item,
          title: title !== undefined ? String(title).trim() : item.title,
          category: category !== undefined ? String(category).trim() : item.category,
          date: date !== undefined ? String(date).trim() : item.date,
          media: media !== undefined ? String(media).trim() : item.media,
          body: body !== undefined ? String(body).trim() : item.body,
          isHeadline: Boolean(isHeadline)
        }
      : item
  );

  list = applyHeroLimit(list, id, Boolean(isHeadline));
  writeArticles(list);

  res.json(sortArticles(list));
});

app.delete('/api/articles/:id', (req, res) => {
  const { id } = req.params;
  const list = readArticles().filter((item) => item.id !== id);
  writeArticles(list);
  res.json(sortArticles(list));
});

app.post('/api/upload', upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Fayl seçilməyib' });
  }
  const url = `${req.protocol}://${req.get('host')}/uploads/${req.file.filename}`;
  res.json({ url });
});

app.listen(PORT, () => {
  console.log(`API işləyir: http://localhost:${PORT}`);
});

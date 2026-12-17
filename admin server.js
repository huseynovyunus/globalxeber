const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const PORT = process.env.PORT || 3099;
const ROOT_DIR = process.cwd();
const SCRAPER_PATH = path.join(ROOT_DIR, 'scraper.js');
const INBOX_PATH = path.join(ROOT_DIR, 'admin-inbox.json');
const ADMIN_HTML_PATH = path.join(ROOT_DIR, 'admin.html');

let isRunning = false;

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const cleanUrl = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && (cleanUrl === '/' || cleanUrl === '/admin.html')) {
    if (fs.existsSync(ADMIN_HTML_PATH)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(ADMIN_HTML_PATH).pipe(res);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('admin.html tapılmadı.');
  }

  if (req.method === 'GET' && cleanUrl === '/admin-inbox.json') {
    if (fs.existsSync(INBOX_PATH)) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return fs.createReadStream(INBOX_PATH).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ articles: [] }));
  }

  if (cleanUrl === '/run-scraper' && req.method === 'POST') {
    if (isRunning) {
      res.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ success: false, error: 'Scraper hazırda işləyir...' }));
    }

    isRunning = true;
    execFile(process.execPath, [SCRAPER_PATH], { cwd: ROOT_DIR }, (err, stdout, stderr) => {
      isRunning = false;
      if (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({
          success: false,
          error: err.message,
          stderr: String(stderr || '')
        }));
      }

      let articles = [];
      try {
        const raw = JSON.parse(fs.readFileSync(INBOX_PATH, 'utf8'));
        articles = Array.isArray(raw) ? raw : (raw.articles || []);
      } catch {
        articles = [];
      }

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        success: true,
        count: articles.length,
        articles,
        stdout: String(stdout || '')
      }));
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ success: false, error: 'Not found' }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Admin panel hazırdır: http://127.0.0.1:${PORT}`);
});

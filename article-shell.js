(async function mountIndexDesignOnArticlePage() {
  try {
    const readArticlePayload = () => {
      const el = document.getElementById('article-data');
      return el ? JSON.parse(el.textContent || '{}') : null;
    };

    let embeddedArticle = readArticlePayload();
    if (!embeddedArticle) {
      await new Promise((resolve) => {
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', resolve, { once: true });
        } else {
          resolve();
        }
      });
      embeddedArticle = readArticlePayload();
    }

    if (!embeddedArticle || !embeddedArticle.id) return;

    const res = await fetch('../index.html', { cache: 'no-store' });
    if (!res.ok) return;

    let shellHtml = await res.text();

    shellHtml = shellHtml
      .replace(/href="\.\/index\.html"/g, 'href="../index.html"')
      .replace(/src="\.\/config\.js"/g, 'src="../config.js"')
      .replace(/const ARTICLES_JSON_URL = '\.\/articles\.json';/g, "const ARTICLES_JSON_URL = '../articles.json';")
      .replace(/const CUSTOM_ARTICLES_JSON_URL = '\.\/custom-articles\.json';/g, "const CUSTOM_ARTICLES_JSON_URL = '../custom-articles.json';")
      .replace(/\.\/news\//g, './');

    const bootInjection = `<script>window.__INITIAL_SEO_ARTICLE__ = ${JSON.stringify(embeddedArticle).replace(/<\//g, '<\\/')};<\/script>`;
    shellHtml = shellHtml.replace('</head>', `${bootInjection}\n</head>`);

    document.open();
    document.write(shellHtml);
    document.close();
  } catch (err) {
    const fallbackEl = document.getElementById('seo-article-content');
    if (fallbackEl) fallbackEl.style.opacity = '1';
    console.warn('Shell load fallback:', err);
  }
})();

(async function mountIndexDesignOnArticlePage() {
  try {
    const dataScript = document.getElementById('article-data');
    if (!dataScript) return;

    const embeddedArticle = JSON.parse(dataScript.textContent || '{}');
    if (!embeddedArticle || !embeddedArticle.id) return;

    const res = await fetch('../index.html', { cache: 'no-store' });
    if (!res.ok) return;

    let shellHtml = await res.text();

    // Ana səhifədəki nisbi yolları ../ ilə düzəlt
    shellHtml = shellHtml
      .replace(/href="\.\/index\.html"/g, 'href="../index.html"')
      .replace(/src="\.\/config\.js"/g, 'src="../config.js"')
      .replace(/const ARTICLES_JSON_URL = '\.\/articles\.json';/g, "const ARTICLES_JSON_URL = '../articles.json';")
      .replace(/const CUSTOM_ARTICLES_JSON_URL = '\.\/custom-articles\.json';/g, "const CUSTOM_ARTICLES_JSON_URL = '../custom-articles.json';")
      .replace(/\.\/news\//g, './');

    // Məqalə məlumatını birbaşa window-a ötür ki, dərhal rendersin
    const bootInjection = `<script>window.__INITIAL_SEO_ARTICLE__ = ${JSON.stringify(embeddedArticle).replace(/<\//g, '<\\/')};<\/script>`;
    shellHtml = shellHtml.replace('</head>', `${bootInjection}\n</head>`);

    document.open();
    document.write(shellHtml);
    document.close();
  } catch (err) {
    console.warn('Shell load fallback:', err);
  }
})();

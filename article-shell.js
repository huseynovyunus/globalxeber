(async function mountIndexDesignOnArticlePage() {
  try {
    const dataScript = document.getElementById('article-data');
    if (!dataScript) return;

    const embeddedArticle = JSON.parse(dataScript.textContent || '{}');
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

    const instantLockStyle = `<style id="instant-media-lock">
      #artMediaGallery .article-hero-media {
        width: 100% !important;
        aspect-ratio: 16 / 9 !important;
        max-height: 460px !important;
        overflow: hidden !important;
      }
      @media (min-width: 640px) {
        #artMediaGallery .article-hero-media {
          height: 460px !important;
          aspect-ratio: auto !important;
        }
      }
      #artMediaGallery .article-hero-media img {
        width: 100% !important;
        height: 100% !important;
        object-fit: cover !important;
        object-position: top !important;
        display: block !important;
      }
    </style>`;

    const bootInjection = `${instantLockStyle}\n<script>window.__INITIAL_SEO_ARTICLE__ = ${JSON.stringify(embeddedArticle).replace(/<\//g, '<\\/')};<\/script>`;
    shellHtml = shellHtml.replace('</head>', `${bootInjection}\n</head>`);

    document.open();
    document.write(shellHtml);
    document.close();
  } catch (err) {
    console.warn('Shell load fallback:', err);
  }
})();

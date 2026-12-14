// 4. IMAGE EXTRACTION & CLASSIFICATION FUNKSİYALARI
const seenImages = new Set();

const adSelector = [
    '[class*="banner"]', '[id*="banner"]',
    '[class*="advert"]', '[id*="advert"]',
    '[class*="sponsor"]', '[id*="sponsor"]',
    '[class*="reklam"]', '[id*="reklam"]',
    '.ads', '.ad', '.ad-box', '.ad-wrapper', 'ins.adsbygoogle', '[data-ad]'
].join(',');

const nonArticleZoneSelector = [
    'aside', '[class*="sidebar"]', '[class*="related"]',
    '.other-news', '.read-more', '.widgets'
].join(',');

function isPlaceholderImage(urlStr) {
    const lower = (urlStr || '').toLowerCase();
    return [
        'nophoto', 'no-photo', 'no_photo', 'placeholder', 'no+thumbnail',
        'thunk_600', 'default-image', 'default_image', 'blank.gif',
        'atrk.gif', '1x1.', 'spacer.gif', 'pixel.gif'
    ].some(k => lower.includes(k));
}

function isSystemJunkUrl(urlStr) {
    const lower = (urlStr || '').toLowerCase();
    return (
        isPlaceholderImage(lower) ||
        ['tracker', 'pixel', 'facebook.com/tr', 'vote_b.gif', 'dloader.gif', 'loader.gif', 'spinner']
            .some(k => lower.includes(k))
    );
}

function normalizeImageUrl(rawUrl) {
    const abs = isSafeHttpHref(rawUrl);
    if (!abs) return '';
    try {
        const u = new URL(abs);
        ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid']
            .forEach(p => u.searchParams.delete(p));
        return u.href;
    } catch {
        return abs;
    }
}

function getImageCandidatesFromSrcset(srcset) {
    if (!srcset || typeof srcset !== 'string') return [];
    const parsed = srcset
        .split(',')
        .map(entry => {
            const parts = entry.trim().split(/\s+/);
            const url = parts[0] || '';
            const descriptor = parts[1] || '';
            let weight = 0;
            if (descriptor.endsWith('w')) {
                weight = parseInt(descriptor, 10) || 0;
            } else if (descriptor.endsWith('x')) {
                weight = Math.round((parseFloat(descriptor) || 1) * 1000);
            }
            return { url, weight };
        })
        .filter(item => item.url && !item.url.startsWith('data:image/'));

    parsed.sort((a, b) => b.weight - a.weight);
    return parsed.map(item => item.url);
}

function classifyImage(absUrl, imgEl = null, source = 'dom') {
    if (source === 'json_ld_logo') return 'logo';

    const lowerUrl = absUrl.toLowerCase();
    const altText = (imgEl?.getAttribute('alt') || '').toLowerCase();
    const clsAndId = `${imgEl?.className || ''} ${imgEl?.id || ''}`.toLowerCase();
    const w = parseInt(imgEl?.getAttribute('width'), 10);
    const h = parseInt(imgEl?.getAttribute('height'), 10);

    const adUrlKeywords = [
        '/adv/', '/ads/', '/ad/', 'banner', 'banners', 'sponsor', 'reklam',
        'doubleclick', 'googlesyndication', 'adfox', 'ads2.imv.az', 'catfish', 'promo'
    ];
    if (adUrlKeywords.some(k => lowerUrl.includes(k))) return 'advertisement';
    if (imgEl && (imgEl.matches?.(adSelector) || imgEl.closest?.(adSelector))) return 'advertisement';

    const adDimensions = ['728x90', '300x250', '970x250', '970x90', '160x600', '320x50', '468x60', '240x400'];
    if (!isNaN(w) && !isNaN(h) && adDimensions.includes(`${w}x${h}`)) return 'advertisement';

    const parentLink = imgEl?.closest?.('a[href]');
    if (parentLink && source !== 'article_body') {
        try {
            const linkHref = parentLink.getAttribute('href') || '';
            const linkUrl = new URL(linkHref, pageUrl);
            const pageHost = new URL(pageUrl).hostname.replace(/^www\./, '');
            const linkHost = linkUrl.hostname.replace(/^www\./, '');
            const isAdRedirect = /(utm_source|utm_campaign|aff_id|click_id|reklam|banner|redirect)/i.test(linkUrl.href);
            const isExternalSponsor = linkHost && linkHost !== pageHost && !/(cdn|static|media|img|storage|images)/i.test(linkHost);
            if (isAdRedirect || isExternalSponsor) {
                return 'advertisement';
            }
        } catch {}
    }

    const iconKeywords = [
        'favicon', 'sprite', '/icon', 'icons/', '.ico', 'social2/', '/social/',
        'share', 'emoji', 'whatsapp', 'telegram', 'facebook', 'instagram', 'twitter', 'youtube'
    ];
    if (iconKeywords.some(k => lowerUrl.includes(k) || clsAndId.includes(k))) return 'icon';
    if ((!isNaN(w) && w > 0 && w <= 48) || (!isNaN(h) && h > 0 && h <= 48)) return 'icon';

    const logoKeywords = ['logo', 'brand', 'watermark', 'emblem', 'site-logo'];
    if (logoKeywords.some(k => lowerUrl.includes(k) || altText.includes(k) || clsAndId.includes(k))) {
        return 'logo';
    }
    if (imgEl && imgEl.closest?.('header, nav, footer')) {
        return 'logo';
    }

    if (imgEl && imgEl.closest?.(nonArticleZoneSelector) && source !== 'og_meta') {
        return 'advertisement';
    }

    return 'article';
}

function registerImage(rawUrl, imgEl = null, source = 'dom') {
    if (out.body.classifiedImages.length >= caps.maxImages) return;
    const abs = normalizeImageUrl(rawUrl);
    if (!abs || isSystemJunkUrl(abs) || seenImages.has(abs)) return;

    seenImages.add(abs);
    const imageType = classifyImage(abs, imgEl, source);
    const alt = (imgEl?.getAttribute('alt') || '').trim() || null;

    out.body.classifiedImages.push({
        url: abs,
        image_type: imageType,
        alt,
        source
    });

    if (imageType === 'article') {
        out.body.images.push(abs);
    }
}

function extractImgSrc(imgEl) {
    const attrs = ['src', 'data-src', 'data-lazy-src', 'data-original', 'data-ll-src', 'data-image', 'data-url'];
    for (const attr of attrs) {
        const val = imgEl.getAttribute(attr);
        if (val && val.trim() && !val.trim().startsWith('data:image/')) return val.trim();
    }

    const srcset = imgEl.getAttribute('srcset') || imgEl.getAttribute('data-srcset');
    const candidates = getImageCandidatesFromSrcset(srcset);
    if (candidates.length > 0) return candidates[0];

    const picture = imgEl.closest('picture');
    if (picture) {
        const sourceEl = picture.querySelector('source[srcset], source[data-srcset]');
        const picSrcset = sourceEl?.getAttribute('srcset') || sourceEl?.getAttribute('data-srcset');
        const picCandidates = getImageCandidatesFromSrcset(picSrcset);
        if (picCandidates.length > 0) return picCandidates[0];
    }

    return '';
}

const ogImg = out.head.open_graph.image || out.head.twitter.image;
if (ogImg) {
    registerImage(ogImg, null, 'og_meta');
}

const isDedicatedArticleContainer = contentContainer && contentContainer !== document.body;
if (isDedicatedArticleContainer) {
    contentContainer.querySelectorAll('img').forEach(imgEl => {
        const src = extractImgSrc(imgEl);
        if (src) registerImage(src, imgEl, 'article_body');
    });
}

document.body.querySelectorAll('img').forEach(imgEl => {
    const src = extractImgSrc(imgEl);
    if (src) registerImage(src, imgEl, isDedicatedArticleContainer ? 'page_other' : 'dom');
});

jsonLdArticleImages.forEach(u => {
    const abs = normalizeImageUrl(u);
    if (abs) out.body.jsonLdImages.push(abs);
    registerImage(u, null, 'json_ld');
});
jsonLdLogoImages.forEach(u => registerImage(u, null, 'json_ld_logo'));

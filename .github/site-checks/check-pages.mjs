// Static checks for the Luna locale pages (every locale in site-src/locales.json x homepage + 7 guides).
// No dependencies; run from the repo root:
//   node .github/site-checks/check-pages.mjs
import fs from 'fs';
import path from 'path';

const LOCALE_LIST = JSON.parse(fs.readFileSync('site-src/locales.json', 'utf8'));
const LOCALES = LOCALE_LIST.map(l => l.dir.replace(/\/$/, ''));
const GUIDES = ['learn-english-with-news', 'learn-english-with-stories', 'learn-german-with-stories',
  'learn-languages-with-music', 'learn-russian-with-stories', 'learn-spanish-with-stories', 'learn-turkish-with-stories'];
const pages = [];
for (const l of LOCALES) {
  pages.push(path.join(l, 'index.html'));
  for (const g of GUIDES) pages.push(path.join(l, 'learn', g, 'index.html'));
}

const errors = [];
const fail = (f, msg) => errors.push(`${f}: ${msg}`);
const idsCache = new Map();
const idsOf = (f) => {
  if (!idsCache.has(f)) idsCache.set(f, new Set([...fs.readFileSync(f, 'utf8').matchAll(/\sid="([^"]+)"/g)].map(m => m[1])));
  return idsCache.get(f);
};

const sitemapXml = fs.existsSync('sitemap.xml') ? fs.readFileSync('sitemap.xml', 'utf8') : '';
const lastmods = new Map([...sitemapXml.matchAll(/<loc>https:\/\/lunareaderapp\.com\/([^<]*)<\/loc><lastmod>([^<]+)<\/lastmod>/g)].map(m => [m[1], m[2]]));
for (const f of pages) {
  if (!fs.existsSync(f)) { fail(f, 'missing'); continue; }
  const html = fs.readFileSync(f, 'utf8');
  // SEO head: metadata before any tracking code, large share card that exists, JSON-LD named after the H1,
  // and the sitemap lists the page with the same date as Article.dateModified.
  {
    const head = html.slice(0, html.indexOf('</head>'));
    const core = head.indexOf('window.LunaConsent');
    for (const k of ['name="description"', 'rel="canonical"', 'application/ld+json', 'hreflang="x-default"'])
      if (head.indexOf(k) < 0 || (core >= 0 && head.indexOf(k) > core)) fail(f, `${k} missing or after the tracking code`);
    const og = (head.match(/<meta property="og:image" content="https:\/\/lunareaderapp\.com\/([^"]+)"/) || [])[1];
    if (!og || !fs.existsSync(og)) fail(f, 'og:image missing or file not found');
    if (!/<meta name="twitter:card" content="summary_large_image">/.test(head)) fail(f, 'twitter:card is not summary_large_image');
    const url = f.replace(/index\.html$/, '').split(path.sep).join('/');
    if (!lastmods.has(url)) fail(f, 'not in sitemap.xml');
    const h1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [, ''])[1].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    let ld; try { ld = JSON.parse(head.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]); } catch { fail(f, 'JSON-LD missing or invalid'); }
    for (const n of ld?.['@graph'] || []) {
      if (n['@type'] === 'Article') {
        if (n.headline !== h1) fail(f, 'Article headline differs from H1');
        if (lastmods.has(url) && String(n.dateModified).slice(0, 10) !== lastmods.get(url)) fail(f, `Article dateModified ${n.dateModified} != sitemap ${lastmods.get(url)}`);
        for (const k of ['datePublished', 'dateModified']) if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(n[k] || '')) fail(f, `Article ${k} needs a time zone: ${n[k]}`);
        if (!(Array.isArray(n.image) ? n.image[0] : n.image)) fail(f, 'Article image missing');
      }
      if (n['@type'] === 'BreadcrumbList' && n.itemListElement.at(-1).name !== h1) fail(f, 'breadcrumb name differs from H1');
    }
  }
  const head = (html.match(/<head[^>]*>([\s\S]*?)<\/head>/i) || [])[1] || '';
  if (/<noscript/i.test(head)) fail(f, '<noscript> inside <head> (ends the head early when JS is off)');
  if (!/<link rel="canonical" href="https:\/\/lunareaderapp\.com\//.test(head)) fail(f, 'canonical missing from head');
  const hreflangs = (head.match(/rel="alternate" hreflang=/g) || []).length;
  // One alternate per locale plus x-default.
  if (hreflangs !== LOCALE_LIST.length + 1) fail(f, `${hreflangs} hreflang links in head, expected ${LOCALE_LIST.length + 1}`);
  for (const m of head.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try { JSON.parse(m[1]); } catch (e) { fail(f, 'invalid JSON-LD: ' + e.message); }
  }
  if (!html.includes('connect.facebook.net') || !html.includes('googletagmanager.com/gtag/js')) fail(f, 'tracking script missing');
  if (!html.includes("fetch('/api/capi'")) fail(f, 'CAPI call missing');
  // SEC-01: optional measurement only through the consent core. No static third-party
  // script/preconnect/pixel, the core runs before any tracking code, and choices can be reopened.
  if (/<script[^>]+src="https?:\/\/(?!lunareaderapp\.com)/i.test(html)) fail(f, 'static third-party <script src> (must load through LunaConsent)');
  if (/<link rel="preconnect" href="https?:\/\/(?!lunareaderapp\.com)/i.test(html)) fail(f, 'static third-party preconnect');
  if (/facebook\.com\/tr\?/.test(html)) fail(f, 'noscript/image pixel present');
  const core = html.indexOf('window.LunaConsent = {'), first = Math.min(...['fbq(', 'gtag(', "clarity("].map(k => { const i = html.indexOf(k); return i < 0 ? Infinity : i; }));
  if (core < 0 || core > first) fail(f, 'consent core missing or after tracking code');
  if (!html.includes('id="cmp"') || !html.includes('data-cmp-open')) fail(f, 'consent panel or footer reopen button missing');
  if (!/if \(!MKT\.granted\.m\) return;[\s\S]{0,40}try \{\s*var payload/.test(html)) fail(f, 'CAPI not gated on ad-measurement consent');
  // Guide "explore" cards: never the guide itself, no duplicates, every target exists in the same locale.
  const rel = (html.match(/<section class="guides"><div class="wrap">([\s\S]*?)<\/div><\/section>/) || [])[1];
  if (rel && /\/learn\/[^/]+\/index\.html$/.test(f)) {
    const cards = [...rel.matchAll(/<a href="([^"]+)"/g)].map(m => m[1]);
    if (new Set(cards).size !== cards.length) fail(f, 'duplicate guide card');
    for (const h of cards) {
      const t = path.normalize(h.startsWith('/') ? h.slice(1) : path.join(path.dirname(f), h)).replace(/[\/]+$/, '');
      if (t === path.dirname(f)) fail(f, `guide card links to itself (${h})`);
      else if (!fs.existsSync(path.join(t, 'index.html'))) fail(f, `guide card target missing (${h})`);
      else if (path.dirname(path.dirname(t)) !== path.dirname(path.dirname(path.dirname(f)))) fail(f, `guide card leaves the locale (${h})`);
    }
  }
  // Locale homepages must not auto-redirect with a relative path (caused /de/de/ 404s).
  if (f !== 'index.html' && /luna_site_language[\s\S]{0,400}location\.replace/.test(html)) fail(f, 'locale page contains the language auto-redirect');
  // Same-page and homepage fragment links must point at an existing id.
  const dir = path.dirname(f);
  for (const m of html.matchAll(/href="((?:\.\.\/)*)#([^"]+)"/g)) {
    const target = m[1] ? path.join(dir, m[1], 'index.html') : f;
    if (!fs.existsSync(target)) { fail(f, `fragment target page missing: ${m[1]}#${m[2]}`); continue; }
    if (!idsOf(target).has(m[2])) fail(f, `broken fragment ${m[1]}#${m[2]}`);
  }
}

try {
  const cfg = JSON.parse(fs.readFileSync('staticwebapp.config.json', 'utf8'));
  const h = cfg.globalHeaders || {};
  if (!h['Content-Security-Policy-Report-Only'] && !h['Content-Security-Policy']) errors.push('staticwebapp.config.json: no CSP header');
} catch (e) { errors.push('staticwebapp.config.json: ' + e.message); }

if (errors.length) {
  console.error(errors.join('\n'));
  console.error(`\n${errors.length} problem(s) in ${pages.length} pages`);
  process.exit(1);
}
console.log(`OK: ${pages.length} pages checked`);

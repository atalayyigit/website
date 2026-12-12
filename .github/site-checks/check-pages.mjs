// Static checks for the 88 Luna locale pages. No dependencies; run from the repo root:
//   node .github/site-checks/check-pages.mjs
import fs from 'fs';
import path from 'path';

const LOCALES = ['', 'tr', 'ru', 'ar', 'fr', 'zh-hans', 'de', 'el', 'es', 'ja', 'ko'];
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

for (const f of pages) {
  if (!fs.existsSync(f)) { fail(f, 'missing'); continue; }
  const html = fs.readFileSync(f, 'utf8');
  const head = (html.match(/<head[^>]*>([\s\S]*?)<\/head>/i) || [])[1] || '';
  if (/<noscript/i.test(head)) fail(f, '<noscript> inside <head> (ends the head early when JS is off)');
  if (!/<link rel="canonical" href="https:\/\/lunasoft\.com\.tr\//.test(head)) fail(f, 'canonical missing from head');
  const hreflangs = (head.match(/rel="alternate" hreflang=/g) || []).length;
  if (hreflangs < 11) fail(f, `only ${hreflangs} hreflang links in head`);
  for (const m of head.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try { JSON.parse(m[1]); } catch (e) { fail(f, 'invalid JSON-LD: ' + e.message); }
  }
  if (!html.includes('connect.facebook.net') || !html.includes('googletagmanager.com/gtag/js')) fail(f, 'tracking script missing');
  if (!html.includes("fetch('/api/capi'")) fail(f, 'CAPI call missing');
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

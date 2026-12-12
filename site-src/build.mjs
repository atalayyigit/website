// Builds the 11 Luna homepages and 77 guides from shared templates.
//   node site-src/build.mjs          write the pages
//   node site-src/build.mjs --check  fail if a committed page differs from the build
// Sources: site-src/locales.json, site-src/home/template.html + home/strings/<code>.json,
// site-src/guide-template.html + guides/<code>/<slug>/{meta.json,main.html,related.html},
// site-src/partials/ (tracking + store scripts, shared by every page) and site-src/ppid.json.
// Story samples and hints are read from luna/redesign-ui.js (one copy).
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = path.join(ROOT, 'site-src');
const SITE = 'https://lunasoft.com.tr/';
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

const locales = JSON.parse(read('site-src/locales.json'));
const template = read('site-src/home/template.html');
const guideTemplate = read('site-src/guide-template.html');
const GUIDES = ['learn-english-with-news', 'learn-english-with-stories', 'learn-german-with-stories', 'learn-languages-with-music', 'learn-russian-with-stories', 'learn-spanish-with-stories', 'learn-turkish-with-stories'];
const rootRedirect = read('site-src/partials/root-redirect.html');
const headTracking = read('site-src/partials/head-tracking.html');
const bodyTracking = read('site-src/partials/body-tracking.html');
// App Store custom product page per guide (ppid). Keep in sync with the store hrefs in each guide.
const PPID = JSON.parse(read('site-src/ppid.json'));
const ui = read('luna/redesign-ui.js');
const jsObject = name => JSON.parse(ui.match(new RegExp('const ' + name + '=(\\{.*?\\});\\n'))[1]);
const samples = jsObject('samples');
const hints = jsObject('dictionaries');
const STORY_TABS = ['en', 'tr', 'ru', 'de', 'es'];

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const stripTags = s => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// page: '' for a homepage, 'learn/<slug>/' for a guide.
function baseOf(loc, page) {
  return '../'.repeat((loc.dir ? 1 : 0) + (page ? 2 : 0));
}
function href(from, to, page) {
  if (from.code === to.code) return './';
  return (baseOf(from, page) + to.dir + page) || './';
}

function localeLinks(loc, page) {
  return locales.map(l => `<a data-locale-link href="${href(loc, l, page)}" lang="${l.lang}" hreflang="${l.hreflang}"${l.code === loc.code ? ' aria-current="page"' : ''}>${l.label}</a>`).join('');
}
const fileCode = loc => loc.code.toLowerCase();

function shared(loc, s, page) {
  const base = baseOf(loc, page);
  return {
    base,
    lang: loc.lang,
    site_lang: loc.code,
    dir_attr: loc.rtl ? ' dir="rtl"' : '',
    canonical: SITE + loc.dir + page,
    og_locale: loc.og,
    hreflang: locales.map(l => `<link rel="alternate" hreflang="${l.hreflang}" href="${SITE + l.dir + page}">`).join('\n')
      + `\n<link rel="alternate" hreflang="x-default" href="${SITE + page}">`,
    og_alternates: locales.filter(l => l.code !== loc.code).map(l => `<meta property="og:locale:alternate" content="${l.og}">`).join('\n'),
    nav_langs: localeLinks(loc, page),
    footer_langs: localeLinks(loc, page),
    lang_options: locales.map(l => `<option value="${l.code}" data-url="${href(loc, l, page)}"${l.code === loc.code ? ' selected' : ''}>${l.label}</option>`).join(''),
    support_link: `<a href="${base}support.html">${s.footer_support}</a>`,
    body_tracking: bodyTracking,
  };
}

function computed(loc, s) {
  const base = loc.dir ? '../' : '';
  const story = samples[loc.code] ? loc.code : 'en';
  const sample = samples[story];
  const hint = (hints[loc.code] || hints.en).hint;
  return {
    base,
    lang: loc.lang,
    site_lang: loc.code,
    dir_attr: loc.rtl ? ' dir="rtl"' : '',
    canonical: SITE + loc.dir,
    og_locale: loc.og,
    root_redirect: loc.code === 'en' ? rootRedirect : '',
    hreflang: locales.map(l => `<link rel="alternate" hreflang="${l.hreflang}" href="${SITE + l.dir}">`).join('\n')
      + `\n<link rel="alternate" hreflang="x-default" href="${SITE}">`,
    og_alternates: locales.filter(l => l.code !== loc.code).map(l => `<meta property="og:locale:alternate" content="${l.og}">`).join('\n'),
    nav_langs: localeLinks(loc, ''),
    footer_langs: localeLinks(loc, ''),
    lang_options: locales.map(l => `<option value="${l.code}" data-url="${href(loc, l, '')}"${l.code === loc.code ? ' selected' : ''}>${l.label}</option>`).join(''),
    story_tabs: STORY_TABS.map(c => {
      const l = locales.find(x => x.code === c);
      return `<button${c === story ? ' class="active"' : ''} data-story="${c}" aria-pressed="${c === story}">${l.label}</button>`;
    }).join(''),
    story: `<h3 id="story-name">${esc(sample.title)}</h3>\n      <p id="story-body" lang="${story}">${esc(sample.text.replace(/\[([^|]+)\|[^\]]+\]/g, '$1'))}</p>\n      <div id="translation" role="status" aria-live="polite">${esc(hint)}</div>`,
    support_link: `<a href="${base}support.html">${s.footer_support}</a>`,
    head_tracking: headTracking.replace('{{@ppid_param}}', ''),
    body_tracking: bodyTracking,
  };
}

// FAQPage in JSON-LD must say exactly what the visible FAQ says.
function syncJsonLd(html) {
  const faq = html.match(/<section[^>]*id="faq"[^>]*>([\s\S]*?)<\/section>/);
  const pairs = faq ? [...faq[1].matchAll(/<details[^>]*>\s*<summary>([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>/g)].map(m => [stripTags(m[1]).trim(), stripTags(m[2]).trim()]) : [];
  return html.replace(/(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/, (all, a, json, b) => {
    const data = JSON.parse(json);
    for (const node of data['@graph'] || []) {
      if (node['@type'] === 'FAQPage' && pairs.length) {
        node.mainEntity = pairs.map(([q, ans]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: ans } }));
      }
    }
    return a + JSON.stringify(data) + b;
  });
}

function fill(tpl, s, c, where) {
  let html = tpl.replace(/\{\{([a-z0-9_]+)\}\}/g, (m, k) => {
    if (!(k in s)) throw new Error(`${where}: missing string "${k}"`);
    return s[k];
  });
  html = html.replace(/\{\{@root_redirect\}\}\n/, c.root_redirect ? c.root_redirect + '\n' : '');
  html = html.replace(/\{\{@([a-z_]+)\}\}/g, (m, k) => {
    if (!(k in c)) throw new Error(`${where}: unknown marker ${k}`);
    return c[k];
  });
  return versionAssets(responsiveImages(syncJsonLd(html)));
}

// CSS/JS are served with a one-year immutable cache (staticwebapp.config.json), so every
// reference carries a content hash: a changed file gets a new URL, an unchanged one stays cached.
const hashCache = new Map();
function versionAssets(html) {
  return html.replace(/((?:href|src)="(?:\.\.\/)*)(luna\/[\w-]+\.(?:css|js))"/g, (m, pre, file) => {
    if (!hashCache.has(file)) hashCache.set(file, crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, file))).digest('hex').slice(0, 10));
    return `${pre}${file}?v=${hashCache.get(file)}"`;
  });
}

// App screenshots ship at 780px; smaller -390/-520 copies sit next to them. Add srcset where both exist.
function responsiveImages(html) {
  return html.replace(/<img src="((?:\.\.\/)*)(luna\/assets\/app\/[\w\/-]+)\.webp"(?![^>]*srcset)/g, (m, pre, file) => {
    for (const w of [390, 520]) if (!fs.existsSync(path.join(ROOT, `${file}-${w}.webp`))) throw new Error(`missing ${file}-${w}.webp (run cwebp -resize)`);
    return `${m} srcset="${pre}${file}-390.webp 390w, ${pre}${file}-520.webp 520w, ${pre}${file}.webp 780w"`;
  }).replace(/<link rel="preload" as="image" href="((?:\.\.\/)*)(luna\/assets\/app\/[\w\/-]+)\.webp"/g, (m, pre, file) => {
    // Must match the <img> it preloads (srcset + sizes), or the browser fetches two files.
    const img = html.match(new RegExp(`<img src="${pre.replace(/\./g, '\\.')}${file}\\.webp"[^>]*sizes="([^"]+)"`));
    if (!img) throw new Error(`preload ${file}: no matching <img sizes>`);
    return `${m} imagesrcset="${pre}${file}-390.webp 390w, ${pre}${file}-520.webp 520w, ${pre}${file}.webp 780w" imagesizes="${img[1]}"`;
  });
}

const homeStrings = loc => JSON.parse(fs.readFileSync(path.join(SRC, 'home', 'strings', fileCode(loc) + '.json'), 'utf8'));

function build(loc) {
  const s = homeStrings(loc);
  return fill(template, s, computed(loc, s), loc.code);
}

function buildGuide(loc, slug) {
  const dir = path.join(SRC, 'guides', fileCode(loc), slug);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  const page = `learn/${slug}/`;
  const s = { ...homeStrings(loc), title: meta.title, description: meta.description, jsonld: meta.jsonld,
    main: fs.readFileSync(path.join(dir, 'main.html'), 'utf8'), related: fs.readFileSync(path.join(dir, 'related.html'), 'utf8') };
  const c = shared(loc, s, page);
  c.home = c.base + loc.dir;
  c.preload = meta.preload ? `<link rel="preload" as="image" href="${c.base}${meta.preload}" fetchpriority="high">\n` : '';
  c.head_tracking = headTracking.replace('{{@ppid_param}}', PPID[slug] ? '&ppid=' + PPID[slug] : '');
  // main.html may use {{@base}} for asset paths; resolve it before the page-level fill.
  s.main = s.main.replace(/\{\{@base\}\}/g, c.base);
  return fill(guideTemplate, s, c, `${loc.code}/${slug}`);
}

const jobs = [];
for (const loc of locales) {
  jobs.push({ out: path.join(ROOT, loc.dir, 'index.html'), make: () => build(loc), code: loc.code });
  for (const slug of GUIDES) jobs.push({ out: path.join(ROOT, loc.dir, 'learn', slug, 'index.html'), make: () => buildGuide(loc, slug), code: loc.code });
}
const check = process.argv.includes('--check');
const only = process.argv.filter(a => !a.startsWith('--')).slice(2);
let stale = [];
let written = 0;
for (const job of jobs) {
  if (only.length && !only.includes(job.code)) continue;
  const html = job.make();
  if (check) {
    if (!fs.existsSync(job.out) || fs.readFileSync(job.out, 'utf8') !== html) stale.push(path.relative(ROOT, job.out));
  } else if (!fs.existsSync(job.out) || fs.readFileSync(job.out, 'utf8') !== html) {
    fs.writeFileSync(job.out, html); written++;
  }
}
if (check) {
  if (stale.length) { console.error('Out of date (run node site-src/build.mjs):\n' + stale.join('\n')); process.exit(1); }
  console.log(`OK: ${jobs.length} pages match site-src`);
} else console.log(`${written} page(s) written, ${jobs.length - written} unchanged`);

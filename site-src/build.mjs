// Builds the Luna homepage and 7 guides for every locale in site-src/locales.json from shared templates.
//   node site-src/build.mjs          write the pages
//   node site-src/build.mjs --check  fail if a committed page, sitemap.xml, llms.txt or llms-full.txt differs from the build
// Also writes sitemap.xml, llms.txt (from site-src/llms.md) and llms-full.txt. A page's lastmod / Article dateModified comes from
// site-src/lastmod.json and moves only when its content fingerprint changes (site-src/content.mjs). The visible
// "Last updated" line of a guide is written from the same date ({{@updated}} / {{@updated_long}} in main.html).
//   node site-src/build.mjs --rebaseline  after a change to fingerprint() itself: store the new fingerprints, keep every date
// Sources: site-src/locales.json, site-src/home/template.html + home/strings/<code>.json,
// site-src/guide-template.html + guides/<code>/<slug>/{meta.json,main.html,related.html},
// site-src/partials/ (tracking + store scripts, shared by every page) and site-src/ppid.json.
// Story samples and hints are read from luna/redesign-ui.js (one copy).
import fs from 'fs';
import { fileURLToPath } from 'node:url';
import path from 'path';
import crypto from 'crypto';
import { fingerprint, mainText } from './content.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'site-src');
const SITE = 'https://lunareaderapp.com/';
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

const locales = JSON.parse(read('site-src/locales.json'));
const template = read('site-src/home/template.html');
const guideTemplate = read('site-src/guide-template.html');
// Language the guide is about (store referrer / events). Music covers every language.
const TARGET = { 'learn-english-with-news': 'en', 'learn-english-with-stories': 'en', 'learn-german-with-stories': 'de', 'learn-languages-with-music': 'music', 'learn-russian-with-stories': 'ru', 'learn-spanish-with-stories': 'es', 'learn-turkish-with-stories': 'tr' };
const GUIDES = ['learn-english-with-news', 'learn-english-with-stories', 'learn-german-with-stories', 'learn-languages-with-music', 'learn-russian-with-stories', 'learn-spanish-with-stories', 'learn-turkish-with-stories'];
const rootRedirect = read('site-src/partials/root-redirect.html');
const headTracking = read('site-src/partials/head-tracking.html');
const bodyTracking = read('site-src/partials/body-tracking.html');
const consentPanel = read('site-src/partials/consent-panel.html').trimEnd();
// App Store custom product page per guide (ppid). Keep in sync with the store hrefs in each guide.
const PPID = JSON.parse(read('site-src/ppid.json'));
const ui = read('luna/redesign-ui.js');
const jsObject = name => JSON.parse(ui.match(new RegExp('const ' + name + '=(\\{.*?\\});\\n'))[1]);
const samples = jsObject('samples');
const hints = jsObject('dictionaries');
const drills = jsObject('drills');
const drillSame = jsObject('drillSame');
// Five learning languages, Russian last (one order everywhere on the site).
const STORY_TABS = ['en', 'de', 'es', 'tr', 'ru'];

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
    consent_panel: panel(s, base),
  };
}

function computed(loc, s) {
  const story = samples[loc.code] ? loc.code : 'en';
  const sample = samples[story];
  const hint = (hints[loc.code] || hints.en).hint;
  return {
    ...shared(loc, s, ''),
    root_redirect: loc.code === 'en' ? rootRedirect : '',
    story_tabs: STORY_TABS.map(c => {
      const l = locales.find(x => x.code === c);
      return `<button${c === story ? ' class="active"' : ''} lang="${l.lang}" data-story="${c}" aria-pressed="${c === story}">${l.label}</button>`;
    }).join(''),
    story: `<h3 id="story-name" lang="${story}">${esc(sample.title)}</h3>\n      <p id="story-body" lang="${story}">${esc(sample.text.replace(/\[([^|]+)\|[^\]]+\]/g, '$1'))}</p>\n      <div id="translation" role="status" aria-live="polite">${esc(hint)}</div>`,
    drill_blank: esc(drills[story].blank),
    drill_fill: drills[story].blank.split('___').map(esc).join(`<strong>${esc(drills[story].fill)}</strong>`),
    drill_words: drills[story].words.map(w => `<span>${esc(w)}</span>`).join(''),
    drill_sentence: esc(drills[story].sentence),
    drill_lang: story,
    drill_hint: esc(story === loc.code && drillSame[loc.code] ? drillSame[loc.code][0] : s.anna_is_reading_a_book),
    drill_say: esc(story === loc.code && drillSame[loc.code] ? drillSame[loc.code][1] : s.put_these_words_in_order),
    head_tracking: headTracking.replace('{{@ppid_param}}', ''),
  };
}

// FAQPage in JSON-LD must say exactly what the visible FAQ says.
function syncJsonLd(html) {
  const faq = html.match(/<section[^>]*id="faq"[^>]*>([\s\S]*?)<\/section>/);
  const pairs = faq ? [...faq[1].matchAll(/<details[^>]*>\s*<summary>([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>/g)].map(m => [stripTags(m[1]).trim(), stripTags(m[2]).trim()]) : [];
  const h1 = stripTags((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [, ''])[1]).replace(/\s+/g, ' ').trim();
  return html.replace(/(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/, (all, a, json, b) => {
    const data = JSON.parse(json);
    const graph = data['@graph'] || [];
    const page = graph.find(n => n['@type'] === 'WebPage');
    const app = graph.find(n => n['@type'] === 'SoftwareApplication');
    const article = graph.find(n => n['@type'] === 'Article');
    // Learning targets are not UI locales. Keep store identities on the app, not the publisher.
    app.teaches = ['English', 'German', 'Spanish', 'Turkish', 'Russian'];
    app.operatingSystem = ['iOS', 'Android'];
    // Organization = the company (Lunasoft, lunasoft.com.tr); product profiles (stores, Instagram) belong to the app.
    const org = graph.find(n => n['@type'] === 'Organization');
    if (org.url !== 'https://lunasoft.com.tr/') throw new Error('JSON-LD Organization must be the company (url https://lunasoft.com.tr/)');
    if (org.sameAs) {
      org.sameAs = org.sameAs.filter(url => !app.downloadUrl.includes(url) && !(app.sameAs || []).includes(url));
      if (!org.sameAs.length) delete org.sameAs;
    }
    if (article) {
      article['@id'] = page.url + '#article';
      article.about = { '@id': app['@id'] };
    }
    page.mainEntity = { '@id': (article || app)['@id'] };
    // WebPage name/description and the Article description always repeat the page's own <title> and meta description.
    const title = stripTags((html.match(/<title>([\s\S]*?)<\/title>/) || [, ''])[1]);
    const description = stripTags((html.match(/<meta name="description" content="([^"]*)"/) || [, ''])[1]);
    if (!title || !description) throw new Error('page has no <title> or meta description');
    page.name = title;
    page.description = description;
    if (article) article.description = description;
    for (const node of graph) {
      // The article and its breadcrumb are named after the visible H1, not the <title> (which carries "| Luna Reader").
      if (node['@type'] === 'Article' && h1) node.headline = h1;
      if (node['@type'] === 'BreadcrumbList' && h1) node.itemListElement[node.itemListElement.length - 1].name = h1;
      if (node['@type'] === 'FAQPage' && pairs.length) {
        node.mainEntity = pairs.map(([q, ans]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: ans } }));
      }
    }
    return a + JSON.stringify(data).replace(/</g, '\\u003c') + b;
  });
}

// The consent panel is a partial with its own strings; fill them before it goes into the page.
function panel(s, base) {
  return consentPanel.replace(/\{\{@base\}\}/g, base).replace(/\{\{([a-z0-9_]+)\}\}/g, (m, k) => {
    if (!(k in s)) throw new Error(`consent panel: missing string "${k}"`);
    return s[k];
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

// Visible guide date, in each site language's own long format (same wording the guides have always used).
const UPDATED_ISO = '@@LUNA_UPDATED_ISO@@';
const UPDATED_LONG = '@@LUNA_UPDATED_LONG@@';
const MONTHS = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  tr: ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'],
  ru: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'],
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
  de: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
  el: ['Ιανουαρίου', 'Φεβρουαρίου', 'Μαρτίου', 'Απριλίου', 'Μαΐου', 'Ιουνίου', 'Ιουλίου', 'Αυγούστου', 'Σεπτεμβρίου', 'Οκτωβρίου', 'Νοεμβρίου', 'Δεκεμβρίου'],
  pt: ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'],
};
function localDate(code, iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const month = (MONTHS[code] || [])[m - 1];
  switch (code) {
    case 'zh-Hans': case 'ja': return `${y}年${m}月${d}日`;
    case 'ko': return `${y}년 ${m}월 ${d}일`;
    case 'ru': return `${d} ${month} ${y} г.`;
    case 'es': return `${d} de ${month} de ${y}`;
    case 'pt': return `${d === 1 ? '1º' : d} de ${month} de ${y}`;
    case 'de': return `${d}. ${month} ${y}`;
    case 'fr': return `${d === 1 ? '1er' : d} ${month} ${y}`;
    case 'en': case 'tr': case 'ar': case 'el': return `${d} ${month} ${y}`;
    default: throw new Error(`no date format for ${code}`);
  }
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
  c.target_lang = TARGET[slug];
  c.preload = meta.preload ? `<link rel="preload" as="image" href="${c.base}${meta.preload}" fetchpriority="high">\n` : '';
  c.head_tracking = headTracking.replace('{{@ppid_param}}', PPID[slug] ? '&ppid=' + PPID[slug] : '');
  // The page's date is known only after its fingerprint; these stand in until then.
  c.updated = UPDATED_ISO;
  c.updated_long = UPDATED_LONG;
  if (!s.main.includes('{{@updated}}') || !s.main.includes('{{@updated_long}}')) throw new Error(`${loc.code}/${slug}: main.html has no {{@updated}} / {{@updated_long}}`);
  // main.html may use {{@base}} for asset paths; resolve it before the page-level fill.
  s.main = s.main.replace(/\{\{@base\}\}/g, c.base);
  return fill(guideTemplate, s, c, `${loc.code}/${slug}`);
}

// SWA also serves /tr/ at /tr and /tr/index.html. Use the canonical page
// to resolve directory-sensitive links, including for visitors without JS.
// Keep fragments, external URLs and links with identical resolution untouched.
function stableLinks(html, page) {
  if (page === '/') return html;
  const canonical = new URL(page, SITE);
  const alias = canonical.href.slice(0, -1);
  return html.replace(/(<(?:a|option)\b[^>]*?\s(?:href|data-url)=")([^"#][^"]*)"/g,
    (original, attr, value) => {
      const url = new URL(value, canonical);
      if (url.origin !== canonical.origin || new URL(value, alias).href === url.href) return original;
      return attr + url.pathname + url.search + url.hash + '"';
    });
}

const jobs = [];
for (const loc of locales) {
  jobs.push({ out: path.join(ROOT, loc.dir, 'index.html'), make: () => build(loc), code: loc.code });
  for (const slug of GUIDES) jobs.push({ out: path.join(ROOT, loc.dir, 'learn', slug, 'index.html'), make: () => buildGuide(loc, slug), code: loc.code });
}
const check = process.argv.includes('--check');
const rebaseline = process.argv.includes('--rebaseline');
// Article structured data, applied after the content fingerprint so it does not move any page's date.
// Google asks for an image and for dates with a time zone: the Article gets the page's own share
// image, and its real publish/update days are written as midnight Istanbul time (+03:00).
function articleMarkup(html) {
  if (!html.includes('"@type": "Article"') && !html.includes('"@type":"Article"')) return html;
  const og = (html.match(/<meta property="og:image" content="([^"]+)"/) || [])[1];
  return html.replace(/"@type": ?"Article",/, m => og ? `${m} "image": ["${og}"],` : m)
    .replace(/"(datePublished|dateModified)": ?"(\d{4}-\d{2}-\d{2})"/g, '"$1":"$2T00:00:00+03:00"');
}
const only = process.argv.filter(a => !a.startsWith('--')).slice(2);
let stale = [];
let written = 0;
const TODAY = process.env.LUNA_TODAY || new Date().toISOString().slice(0, 10);
const LASTMOD_FILE = path.join(SRC, 'lastmod.json');
const lastmod = JSON.parse(fs.readFileSync(LASTMOD_FILE, 'utf8'));
let lastmodChanged = false;
const built = new Map();
for (const job of jobs) {
  if (only.length && !only.includes(job.code)) continue;
  let html = job.make();
  const key = path.relative(ROOT, path.dirname(job.out)).split(path.sep).join('/');
  const page = key ? key + '/' : '/';
  const fp = fingerprint(html);
  if (!lastmod[page] || lastmod[page].fp !== fp) {
    if (check) { stale.push(`site-src/lastmod.json (${page} content changed)`); }
    else { lastmod[page] = { fp, date: rebaseline && lastmod[page] ? lastmod[page].date : TODAY }; lastmodChanged = true; }
  }
  const date = (lastmod[page] || {}).date || TODAY;
  html = html.replace(/"dateModified":"[^"]*"/, `"dateModified":"${date}"`);
  html = html.split(UPDATED_ISO).join(date).split(UPDATED_LONG).join(localDate(job.code, date));
  html = articleMarkup(html);
  // Output-only normalization does not change the destination or the content date.
  html = stableLinks(html, page);
  built.set(page, { html, date });
  if (check) {
    if (!fs.existsSync(job.out) || fs.readFileSync(job.out, 'utf8') !== html) stale.push(path.relative(ROOT, job.out));
  } else if (!fs.existsSync(job.out) || fs.readFileSync(job.out, 'utf8') !== html) {
    fs.mkdirSync(path.dirname(job.out), { recursive: true });
    fs.writeFileSync(job.out, html); written++;
  }
}

// sitemap.xml: every generated page with its content date, plus the two hand-kept policy pages.
const EXTRA = [['support.html', '2026-11-30'], ['privacy.html', '2026-11-30']];
function sitemap() {
  const urls = [];
  for (const job of jobs) {
    const key = path.relative(ROOT, path.dirname(job.out)).split(path.sep).join('/');
    const page = key ? key + '/' : '/';
    urls.push(`<url><loc>${SITE}${key ? key + '/' : ''}</loc><lastmod>${lastmod[page].date}</lastmod></url>`);
  }
  for (const [p, d] of EXTRA) urls.push(`<url><loc>${SITE}${p}</loc><lastmod>${d}</lastmod></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}
// llms.txt and llms-full.txt, generated so they cannot go stale. llms.txt comes from site-src/llms.md;
// llms-full.txt is llms.txt followed by the visible text of the English pages.
const enPages = jobs.filter(j => j.code === 'en').map(j => {
  const key = path.relative(ROOT, path.dirname(j.out)).split(path.sep).join('/');
  return { job: j, key, page: key ? key + '/' : '/' };
});
const longDate = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
function llmsShort() {
  // Latest content date among the English pages: moves only when page text changes, never on a plain rebuild.
  const latest = enPages.map(p => lastmod[p.page].date).sort().pop();
  return read('site-src/llms.md').replace('{{PAGES_UPDATED}}', longDate(latest)).trimEnd() + '\n';
}
function llmsFull() {
  const en = enPages.map(({ job, key, page }) => {
    const html = built.get(page)?.html || fs.readFileSync(job.out, 'utf8');
    return `Source: ${SITE}${key ? key + '/' : ''}\nPage content last changed: ${longDate(lastmod[page].date)}\n\n${mainText(html)}`;
  });
  return llmsShort().trimEnd() + '\n\n---\n\nThe sections below contain the visible English text of the website pages, one page per section. Store buttons, navigation and footer are left out.\n\n' + en.join('\n\n---\n\n') + '\n';
}
if (!only.length) {
  for (const [file, body] of [['sitemap.xml', sitemap()], ['llms.txt', llmsShort()], ['llms-full.txt', llmsFull()]]) {
    const out = path.join(ROOT, file);
    const cur = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
    if (cur === body) continue;
    if (check) stale.push(file); else { fs.writeFileSync(out, body); written++; }
  }
}
if (!check && lastmodChanged) fs.writeFileSync(LASTMOD_FILE, JSON.stringify(lastmod, null, 1) + '\n');
if (check) {
  if (stale.length) { console.error('Out of date (run node site-src/build.mjs):\n' + stale.join('\n')); process.exit(1); }
  console.log(`OK: ${jobs.length} pages match site-src`);
} else console.log(`${written} page(s) written, ${jobs.length - written} unchanged`);

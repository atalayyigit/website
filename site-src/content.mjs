// Content helpers shared by build.mjs: the page fingerprint behind sitemap lastmod / Article
// dateModified, and the plain-text rendering used for llms-full.txt.
import crypto from 'crypto';

const pick = (html, re) => { const m = html.match(re); return m ? m[1] : ''; };
const decode = s => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// What a reader or crawler sees as the page's content: title, description, the text of <main>
// and of the related-guides section, and the internal links in them. Tracking, styles, JSON-LD,
// asset hashes and store campaign parameters are left out, so only a real content or link change
// moves the date (Google: lastmod must reflect significant content changes, not every deploy).
export function fingerprint(html) {
  const body = (pick(html, /<main[^>]*>([\s\S]*?)<\/main>/) + pick(html, /<section class="guides">([\s\S]*?)<\/section>/))
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/g, '')
    // The visible "Last updated" line shows this page's own date, so it is not part of the content it dates.
    .replace(/<p class="gp-updated">[\s\S]*?<\/p>/g, '');
  const links = [...body.matchAll(/href="([^"#?]*)/g)].map(m => m[1]).filter(h => h && !/^[a-z]+:/i.test(h));
  const text = decode(body.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const head = [pick(html, /<title>([\s\S]*?)<\/title>/), pick(html, /<meta name="description" content="([^"]*)"/)].map(decode);
  return crypto.createHash('sha256').update(JSON.stringify([head, text, links])).digest('hex').slice(0, 16);
}

// Plain-text decoding for llms-full.txt only: numeric entities too. fingerprint() keeps using decode,
// so page dates do not move.
const decodeText = s => decode(s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))));

// Readable plain text of a page's <main> (headings as markdown), for llms-full.txt.
export function mainText(html) {
  let m = pick(html, /<main[^>]*>([\s\S]*?)<\/main>/)
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/g, '')
    .replace(/<(a|div)[^>]*class="[^"]*\bbadge\b[^"]*"[\s\S]*?<\/\1>/g, '') // store badges
    .replace(/<[^>]*\baria-hidden="true"[^>]*>[\s\S]*?<\/(span|div)>/g, '')
    // The visible "Last updated" line of a guide is left out: the page date is given once, in the section header.
    .replace(/<p class="gp-updated">[\s\S]*?<\/p>/g, '')
    // A bold label followed by its text (feature points, level bands) reads as "Label: text".
    .replace(/<\/b>(?=<(span|small)\b)/g, '</b>: ')
    // The label above a guide's language chips is a span; read it as its own line so the list keeps its heading.
    .replace(/<span class="gp-langs-label">([\s\S]*?)<\/span>/g, '<p>$1:</p>')
    // A list item that holds its own heading or paragraphs is read as those blocks, not as one run-on line.
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/g, (li, inner) => /<(h[1-4]|p)\b/.test(inner) ? inner : li);
  const out = [];
  const re = /<(h[1-4]|p|li|summary|figcaption|blockquote|dt|dd)\b[^>]*>([\s\S]*?)<\/\1>/g;
  let x;
  while ((x = re.exec(m))) {
    const t = decodeText(x[2].replace(/<\/(strong|b|span|em)>(?=[^\s.,;:!?)])/g, '</$1> ').replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (!t) continue;
    const tag = x[1];
    out.push(tag[0] === 'h' ? '#'.repeat(Number(tag[1]) + 1) + ' ' + t : tag === 'li' ? '- ' + t : tag === 'summary' ? '**' + t + '**' : t);
  }
  return out.filter((l, i) => l !== out[i - 1]).join('\n');
}

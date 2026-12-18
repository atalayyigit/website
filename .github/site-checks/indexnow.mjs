// Tell IndexNow (Bing, Yandex, Seznam, Naver …) which pages changed after a deploy.
//   node .github/site-checks/indexnow.mjs <old-sitemap.xml>         dry run: list changed URLs
//   node .github/site-checks/indexnow.mjs <old-sitemap.xml> --send  submit them (only after a live deploy)
// A URL counts as changed when it is new or its <lastmod> moved. The key file is served at the site root.
import fs from 'fs';
const KEY = '863770e15a4ba9e0e99bc0146ac305a1';
const HOST = 'lunareaderapp.com';
const read = f => new Map([...fs.readFileSync(f, 'utf8').matchAll(/<loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod>/g)].map(m => [m[1], m[2]]));
const [oldFile] = process.argv.slice(2).filter(a => !a.startsWith('--'));
if (!fs.existsSync(`${KEY}.txt`) || fs.readFileSync(`${KEY}.txt`, 'utf8').trim() !== KEY) { console.error('key file missing'); process.exit(1); }
const now = read('sitemap.xml'); const before = oldFile ? read(oldFile) : new Map();
const urls = [...now].filter(([u, d]) => before.get(u) !== d).map(([u]) => u);
console.log(`${urls.length} changed URL(s)`); urls.forEach(u => console.log(' ', u));
if (process.argv.includes('--send') && urls.length) {
  const r = await fetch('https://api.indexnow.org/indexnow', { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList: urls.slice(0, 10000) }) });
  console.log('IndexNow', r.status); if (r.status >= 300) process.exit(1);
}

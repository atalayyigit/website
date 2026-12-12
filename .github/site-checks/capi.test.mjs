// Unit checks for api/capi with Meta's endpoint stubbed out: nothing is sent anywhere.
//   node .github/site-checks/capi.test.mjs
import { createRequire } from 'module';
import https from 'https';
import { EventEmitter } from 'events';
import path from 'path';

const require = createRequire(import.meta.url);
let sent = [];
https.request = (opts, cb) => {
  const req = new EventEmitter(); let body = '';
  req.write = d => { body += d; };
  req.end = () => {
    sent.push(JSON.parse(body));
    const res = new EventEmitter(); res.statusCode = 200; cb(res);
    res.emit('data', '{"events_received":1}'); res.emit('end');
  };
  req.destroy = () => {};
  return req;
};
process.env.META_PIXEL_ID = 'test-pixel';
process.env.META_ACCESS_TOKEN = 'test-token';
const fn = require(path.resolve('api/capi/index.js'));
const log = Object.assign(() => {}, { error() {}, warn() {} });
async function call(headers, body, method = 'POST') {
  const ctx = { log }; sent = [];
  await fn(ctx, { method, headers: { 'user-agent': 'UA', 'x-forwarded-for': '1.2.3.4:5', ...headers }, body });
  return { status: ctx.res.status, headers: ctx.res.headers, event: sent[0] && sent[0].data[0] };
}
const ORIGIN = { origin: 'https://lunasoft.com.tr' };
const good = {
  event_name: 'Lead', event_id: 'as_lead_1_abc', event_time: Math.floor(Date.now() / 1000),
  url: 'https://lunasoft.com.tr/tr/?utm_source=fb&fbclid=AbC_1&email=x@y.com#top',
  fbp: 'fb.2.1.2', external_id: 'eid_1',
  custom_data: { content_name: 'AppStore', location: 'hero', lang: 'tr', wrong_store: true, cta: 'download', target_lang: 'de', extra: 'x' }
};
const failures = [];
const expect = (name, ok) => { if (!ok) failures.push(name); };

let r = await call(ORIGIN, good);
expect('same-origin accepted', r.status === 200 && !!r.event);
expect('CORS echoes own origin only', r.headers['Access-Control-Allow-Origin'] === 'https://lunasoft.com.tr');
expect('source URL trimmed', r.event.event_source_url === 'https://lunasoft.com.tr/tr/?utm_source=fb&fbclid=AbC_1');
expect('custom_data allow-listed', JSON.stringify(r.event.custom_data) === '{"content_name":"AppStore","location":"hero","lang":"tr","wrong_store":true,"cta":"download","target_lang":"de"}');
expect('fbc derived from fbclid', /^fb\.1\.\d+\.AbC_1$/.test(r.event.user_data.fbc || ''));
expect('port stripped from IP', r.event.user_data.client_ip_address === '1.2.3.4');
expect('no origin header accepted', (await call({}, good)).status === 200);
r = await call({ origin: 'https://evil.example' }, good);
expect('foreign origin rejected', r.status === 403 && !r.event);
expect('foreign preflight rejected', (await call({ origin: 'https://evil.example' }, '', 'OPTIONS')).status === 403);
expect('own preflight ok', (await call(ORIGIN, '', 'OPTIONS')).status === 204);
expect('foreign page URL dropped', (await call(ORIGIN, { ...good, url: 'https://evil.example/' })).event.event_source_url === '');
expect('unknown event rejected', (await call(ORIGIN, { ...good, event_name: 'Purchase' })).status === 400);
expect('oversized body rejected', (await call(ORIGIN, { ...good, pad: 'x'.repeat(9000) })).status === 413);
expect('bad event_id replaced', (await call(ORIGIN, { ...good, event_id: '<x>' })).event.event_id.startsWith('srv_'));
let last; for (let i = 0; i < 125; i++) last = await call({ ...ORIGIN, 'x-forwarded-for': '9.9.9.9' }, good);
expect('rate limit kicks in', last.status === 429);
expect('other IPs unaffected', (await call({ ...ORIGIN, 'x-forwarded-for': '8.8.8.8' }, good)).status === 200);

if (failures.length) { console.error('FAILED: ' + failures.join(', ')); process.exit(1); }
console.log('OK: CAPI checks passed');

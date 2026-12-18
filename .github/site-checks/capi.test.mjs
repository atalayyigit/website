// Unit checks for api/capi with Meta's endpoint stubbed out: nothing is sent anywhere.
//   node .github/site-checks/capi.test.mjs
import { createRequire } from 'module';
import https from 'https';
import { EventEmitter } from 'events';
import path from 'path';
import fs from 'node:fs';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
let sent = [], responseCode = 200;
const messages = [];
https.request = (opts, cb) => {
  const req = new EventEmitter(); let body = '';
  req.write = d => { body += d; };
  req.end = () => {
    sent.push(JSON.parse(body));
    const res = new EventEmitter(); res.statusCode = responseCode; cb(res);
    res.emit('data', responseCode === 200 ? '{"events_received":1}' : '{"error":{"code":190,"message":"private-upstream-text"}}'); res.emit('end');
  };
  req.destroy = () => {};
  return req;
};
process.env.META_PIXEL_ID = 'test-pixel';
process.env.META_ACCESS_TOKEN = 'test-token';
const fn = require(path.resolve('api/capi/index.js'));
const record = (...args) => messages.push(args);
const log = Object.assign(record, { error:record, warn:record });
async function call(headers, body, method = 'POST') {
  const ctx = { log }; sent = []; messages.length = 0;
  await fn(ctx, { method, headers: { 'user-agent': 'UA', 'x-forwarded-for': '1.2.3.4:5', ...headers }, body });
  return { status: ctx.res.status, headers: ctx.res.headers, event: sent[0] && sent[0].data[0] };
}
const ORIGIN = { origin: 'https://lunareaderapp.com' };
const good = {
  event_name: 'Lead', event_id: 'as_lead_1_abc', event_time: Math.floor(Date.now() / 1000),
  url: 'https://lunareaderapp.com/tr/?utm_source=fb&fbclid=AbC_1&email=x@y.com#top',
  fbp: 'fb.2.1.2', external_id: 'eid_1',
  custom_data: { content_name: 'AppStore', location: 'hero', lang: 'tr', wrong_store: true, cta: 'download', target_lang: 'de', extra: 'x' }
};
const failures = [];
const expect = (name, ok) => { if (!ok) failures.push(name); };

let now = 0;
const limit = require(path.resolve('api/capi/rate-limit.js'))(1, 60, 2, () => now);
expect('independent fixed windows', !limit('a') && !limit('b') && limit('a'));
expect('bounded oldest-first eviction', !limit('c') && limit('b') && !limit('a'));
now = 61;
expect('expired keys restart', !limit('c') && !limit('a') && limit('a'));
let r = await call(ORIGIN, good);
expect('no caching', r.headers['Cache-Control'] === 'no-store');
expect('no per-user values in logs', !JSON.stringify(messages).includes(good.event_id));
expect('one success metric', messages.filter(m => m[0] === '[CAPI] result' && m[1].status === 200 && m[1].event === 'Lead').length === 1);
expect('same-origin accepted', r.status === 200 && !!r.event);
expect('CORS echoes own origin only', r.headers['Access-Control-Allow-Origin'] === 'https://lunareaderapp.com');
expect('source URL trimmed', r.event.event_source_url === 'https://lunareaderapp.com/tr/?utm_source=fb');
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
// This application has one Azure deployment and PR previews, not every SWA tenant.
for (const host of ['www.lunareaderapp.com','happy-cliff-072f66c0f.3.azurestaticapps.net',
    'happy-cliff-072f66c0f-13.eastus2.3.azurestaticapps.net']) {
  const origin = 'https://' + host;
  expect('trusted ' + host, (await call({ origin }, '', 'OPTIONS')).status === 204);
  const url = origin + '/tr/';
  expect('trusted source ' + host, (await call({ origin }, { ...good, url })).event?.event_source_url === url);
}
for (const origin of ['https://other.6.azurestaticapps.net','https://happy-cliff-072f66c0f-other.3.azurestaticapps.net',
    'https://happy-cliff-072f66c0f.3.azurestaticapps.net.example','https://lunareaderapp.com:8080','http://lunareaderapp.com']) {
  expect('untrusted ' + origin, (await call({ origin }, '', 'OPTIONS')).status === 403);
  const event = (await call(ORIGIN, { ...good, url: origin + '/tr/?fbclid=sample' })).event;
  expect('untrusted source ' + origin, event?.event_source_url === '' && !event.user_data.fbc);
}
const filtered = await call(ORIGIN, { ...good, url: ORIGIN.origin + '/?utm_extra=unexpected&utm_medium=paid&lang=tr&gclid=test#top' });
expect('limited attribution fields', filtered.event.event_source_url === ORIGIN.origin + '/?utm_medium=paid&lang=tr');
// Azure SWA appends "<visitor>:<port>, <edge>:<port>" after any client-sent X-Forwarded-For
// (measured on PR 5's preview), so the visitor is the second-to-last entry.
const ipOf = async (xff, extra = {}) => (await call({ ...ORIGIN, 'x-forwarded-for': xff, ...extra }, good)).event?.user_data.client_ip_address;
expect('platform pair: visitor, not edge', await ipOf('81.214.10.20:51234, 20.8.132.166:443') === '81.214.10.20');
expect('forged XFF ignored', await ipOf('8.8.4.4, 81.214.10.20:51234, 20.8.132.166:443') === '81.214.10.20');
expect('forged list ignored', await ipOf('8.8.4.4, 10.1.1.1, 81.214.10.20:51234, 20.8.132.166:443') === '81.214.10.20');
expect('client IP headers not trusted', await ipOf('', { 'x-azure-clientip':'8.8.4.4', 'x-real-ip':'8.8.4.4', 'client-ip':'8.8.4.4', 'cf-connecting-ip':'8.8.4.4' }) === undefined);
expect('bracketed IPv6 with port', await ipOf('[2a02:ff0:3::1]:443, 20.8.132.166:443') === '2a02:ff0:3::1');
expect('bare IPv6', await ipOf('2a02:ff0:3::1, 20.8.132.166:443') === '2a02:ff0:3::1');
expect('IPv4-mapped IPv6 unwrapped', await ipOf('::ffff:81.214.10.20, 20.8.132.166:443') === '81.214.10.20');
for (const bad of ['10.0.0.5:1', '192.168.1.2', '172.20.0.1', '100.64.1.1', '127.0.0.1', '169.254.1.1', '::1', 'fd00::1', 'fe80::1', 'unknown', '999.1.1.1', '1.2.3'])
  expect('non-public not sent: ' + bad, await ipOf(bad + ', 20.8.132.166:443') === undefined);
expect('single entry still used', await ipOf('81.214.10.20:5') === '81.214.10.20');
expect('missing IP omitted', !(await call({...ORIGIN,'x-forwarded-for':''}, good)).event.user_data.client_ip_address);
for (let n=0; n<2; n++) {
  const replay = await call(ORIGIN, good);
  expect('event ID preserved on retry', replay.event?.event_id === good.event_id);
}
// Execute only the tracking partial, with no browser or network access.
const tracking = fs.readFileSync('site-src/partials/body-tracking.html','utf8').split('<script>')[2].split('</script>')[0];
for (const m of [false, true]) {
  const pixel = [], server = [], storage = new Map();
  const ctx = {
    LunaConsent:{granted:{m},externalId:()=>'',initial:true}, URL,
    location:new URL(ORIGIN.origin), document:{cookie:''}, navigator:{userAgent:'test'},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
    fbq:(_,name,data,opts)=>pixel.push([name,opts.eventID]),
    fetch:async (url,opts)=>{const e=JSON.parse(opts.body);server.push([e.event_name,e.event_id]);}
  };
  ctx.window=ctx;
  vm.runInNewContext(tracking,ctx,{timeout:1000});
  ctx.trackStoreClick('AppStore','hero');
  ctx.trackStoreClick('AppStore','hero');
  expect('ad consent and repeat suppression', pixel.map(x=>x[0]).join(',') === (m?'PageView,Lead,AppStoreClick,AppStoreClick':''));
  expect('paired Pixel/CAPI IDs', JSON.stringify(pixel)===JSON.stringify(server) && pixel.every(x=>x[1]));
}
responseCode = 400;
const upstream = await call(ORIGIN, good);
expect('upstream error counted without provider text', upstream.status === 400 &&
  messages.filter(m => m[0] === '[CAPI] result' && m[1].status === 400).length === 1 &&
  !JSON.stringify(messages).includes('private-upstream-text'));
responseCode = 200;
await call(ORIGIN, { ...good, event_name: 'user-supplied-value' });
expect('untrusted event not logged', !JSON.stringify(messages).includes('user-supplied-value'));
let last; for (let i = 0; i < 125; i++) last = await call({ ...ORIGIN, 'x-forwarded-for': '9.9.9.9' }, good);
expect('rate limit kicks in', last.status === 429);
expect('other IPs unaffected', (await call({ ...ORIGIN, 'x-forwarded-for': '8.8.8.8' }, good)).status === 200);

if (failures.length) { console.error('FAILED: ' + failures.join(', ')); process.exit(1); }
console.log('OK: CAPI checks passed');

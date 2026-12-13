import assert from 'node:assert/strict';
import fs from 'node:fs';
import handler from '../../api/csp-report/index.js';

const headers = JSON.parse(fs.readFileSync('staticwebapp.config.json')).globalHeaders;
assert.match(headers['Content-Security-Policy-Report-Only'], /; report-to luna-csp$/);
assert.equal(headers['Reporting-Endpoints'], 'luna-csp="/api/csp-report"');
const logs = [];
async function check(body, expected, extra = {}, method = 'POST') {
  const context = {log: (...args) => logs.push(args)};
  await handler(context, {method, headers: {'content-type':'application/reports+json', ...extra}, body});
  assert.equal(context.res.status, expected);
  assert.equal(context.res.headers['Cache-Control'], 'no-store');
}
const r = {type:'csp-violation', url:'https://example.org/?private=1',
  body:{disposition:'report', effectiveDirective:'script-src-elem', sample:'private'}};
await check([r,r], 204);
await check(Buffer.from(JSON.stringify([r])), 204);
await check([{...r, body:{...r.body,effectiveDirective:'private'}}],204);
await check([],405,{},'GET');
await check([],415,{'content-type':'text/plain'});
await check([],403,{'sec-fetch-site':'cross-site'});
await check('{',400);
await check({},400);
await check([r],413,{'content-length':'32769'});
await check(Array(65).fill(r),413);
await check(['x'.repeat(32769)],413);
assert.deepEqual(logs, [2,1].map(n => ['[CSP] counts', {'script-src-elem':n}]));
console.log('OK: CSP header, 11 requests, aggregate logs only');

await check([], 400);
await check([null], 400);
await check([r, {type:'csp-violation',body:{}}], 400);
await check([r], 400, {'content-length':'bogus'});
await check([r], 415, {'content-encoding':'gzip'});
await check([r], 415, {'content-type':'application/reports+json; bad'});
await check([r], 204, {'content-type':'application/reports+json; charset=utf-8'});
const sample = {log:(...args)=>logs.push(args)};
const base = {method:'POST',headers:{'content-type':'application/reports+json'},body:[r]};
await handler(sample,{...base,rawBody:' '.repeat(32769)});
assert.equal(sample.res.status,413);
await handler(sample,{...base,rawBody:JSON.stringify([r])});
assert.equal(sample.res.status,204);
const wk = {'content-type':'application/csp-report'};
await check(r,204,wk);
await check(Buffer.from(JSON.stringify(r)),204,wk);
await check([r],400,wk);
await check({type:'unknown'},400,wk);
await check(r,400);
// Client-supplied address headers neither create a separate budget nor trigger a
// per-address limit: 40 requests from one claimed address all succeed.
const claimed = {'x-azure-clientip':'192.0.2.1','x-forwarded-for':'192.0.2.1, 198.51.100.7'};
for (let i=0;i<40;i++) await check([r],204,claimed);
// Even when no client address is provided, the total request count is bounded.
let rejected = false;
for (let i=0;i<301;i++) {
  await handler(sample,base);
  if (sample.res.status===429) { rejected=true; break; }
  assert.equal(sample.res.status,204);
}
assert.ok(rejected);
assert.equal(sample.res.headers['Retry-After'],'60');
assert.ok(logs.every(([key, counts]) => key==='[CSP] counts' &&
  Object.keys(counts).join()==='script-src-elem' && Number.isInteger(counts['script-src-elem'])));
console.log('OK: CSP malformed, raw body, worker limit, spoofed address headers ignored, log allowlist');

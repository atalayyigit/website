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

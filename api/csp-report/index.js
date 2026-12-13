'use strict';

// Browser reports may include a URL with campaign IDs. Never log or forward the body.
// Aggregate only bounded directive names. Reports are untrusted diagnostics.
const allowed = new Set([
  'default-src', 'script-src', 'script-src-elem', 'script-src-attr', 'connect-src',
  'img-src', 'style-src', 'style-src-elem', 'style-src-attr', 'font-src', 'media-src',
  'frame-src', 'worker-src', 'object-src', 'base-uri', 'form-action', 'frame-ancestors'
]);

module.exports = async function (context, req) {
  const reply = status => { context.res = {status, headers: {'Cache-Control': 'no-store'}}; };
  if (req.method !== 'POST') return reply(405);
  const headers = req.headers || {};
  if (!/^application\/reports\+json(?:\s*;|$)/i.test(headers['content-type'] || '')) return reply(415);
  if (headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin') return reply(403);
  const limit = 32768;
  if (Number(headers['content-length']) > limit) return reply(413);
  let reports = req.body;
  if (Buffer.isBuffer(reports)) reports = reports.toString('utf8');
  if (typeof reports === 'string') {
    if (Buffer.byteLength(reports) > limit) return reply(413);
    try { reports = JSON.parse(reports); } catch { return reply(400); }
  }
  if (!Array.isArray(reports)) return reply(400);
  if (reports.length > 64 || Buffer.byteLength(JSON.stringify(reports)) > limit) return reply(413);
  const counts = {};
  for (const report of reports) {
    if (report?.type !== 'csp-violation' || report.body?.disposition !== 'report') continue;
    const directive = report.body.effectiveDirective;
    if (allowed.has(directive)) counts[directive] = (counts[directive] || 0) + 1;
  }
  if (Object.keys(counts).length) context.log('[CSP] counts', counts);
  reply(204);
};

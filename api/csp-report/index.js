'use strict';

const createLimiter = require('../capi/rate-limit');
const { randomBytes, createHmac } = require('node:crypto');
const { isIP } = require('node:net');

// Soft limits per warm worker. A missing or untrusted client header cannot
// disable the worker budget. Never use a reported URL or a cookie as a key.
const perWorker = createLimiter(300, 60000, 1);
const perSource = createLimiter(30, 60000, 512);
const ephemeralKey = randomBytes(32);
const bytes = 32768;
const allowed = new Set([
  'default-src', 'script-src', 'script-src-elem', 'script-src-attr', 'connect-src',
  'img-src', 'style-src', 'style-src-elem', 'style-src-attr', 'font-src', 'media-src',
  'frame-src', 'worker-src', 'object-src', 'base-uri', 'form-action', 'frame-ancestors'
]);

module.exports = async function (context, req) {
  const reply = status => {
    const headers = {'Cache-Control': 'no-store'};
    if (status === 429) headers['Retry-After'] = '60';
    context.res = {status, headers};
  };
  if (req.method !== 'POST') return reply(405);
  const h = req.headers || {};
  if (perWorker('reports')) return reply(429);
  // Advisory only, until Azure's proxy header behavior has been established.
  const ip = h['x-azure-clientip'];
  if (typeof ip === 'string' && ip.length <= 45 && isIP(ip) &&
      perSource(createHmac('sha256', ephemeralKey).update(ip).digest('hex'))) return reply(429);
  if (h['sec-fetch-site'] && h['sec-fetch-site'] !== 'same-origin') return reply(403);
  const single = /^application\/csp-report(?:\s*;\s*charset=(?:"utf-8"|utf-8))?$/i.test(h['content-type'] || '');
  if (!single && !/^application\/reports\+json(?:\s*;\s*charset=(?:"utf-8"|utf-8))?$/i.test(h['content-type'] || '')) return reply(415);
  if (h['content-encoding'] && h['content-encoding'] !== 'identity') return reply(415);
  const len = h['content-length'];
  if (len !== undefined && !/^\d+$/.test(len)) return reply(400);
  if (Number(len) > bytes) return reply(413);
  const raw = req.rawBody ?? req.body;
  let reports;
  try {
    if (Buffer.isBuffer(raw) || typeof raw === 'string') {
      if (Buffer.byteLength(raw) > bytes) return reply(413);
      reports = JSON.parse(raw.toString('utf8'));
    } else {
      if (!Array.isArray(raw) && !(single && raw && typeof raw === 'object')) return reply(400);
      if (raw.length > 64 || Buffer.byteLength(JSON.stringify(raw)) > bytes) return reply(413);
      reports = raw;
    }
  } catch { return reply(400); }
  // WebKit 27 sends a single Reporting API envelope as application/csp-report.
  // Do not accept arbitrary JSON or reinterpret a legacy report as a batch.
  if (single) {
    if (reports?.type !== 'csp-violation') return reply(400);
    reports = [reports];
  }
  if (!Array.isArray(reports) || reports.length === 0) return reply(400);
  if (reports.length > 64) return reply(413);
  const counts = {};
  for (const report of reports) {
    if (!report || typeof report.type !== 'string') return reply(400);
    if (report.type !== 'csp-violation') continue;
    const body = report.body;
    if (!body || typeof body.effectiveDirective !== 'string' ||
        !['report', 'enforce'].includes(body.disposition)) return reply(400);
    // Ignore other report types and future directives without logging their contents.
    const d = body.effectiveDirective;
    if (body.disposition === 'report' && allowed.has(d)) counts[d] = (counts[d] || 0) + 1;
  }
  if (Object.keys(counts).length) context.log('[CSP] counts', counts);
  reply(204);
};

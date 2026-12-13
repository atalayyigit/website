'use strict';

const net = require('net');

// Visitor IP on Azure Static Web Apps managed functions.
// Measured on a PR preview (2026-12-13, PR 5): the platform APPENDS "<visitor>:<port>, <edge>:<port>"
// to X-Forwarded-For and keeps whatever the client sent in front of it. A plain request has
// 2 entries; a request carrying its own X-Forwarded-For has those entries first. So the visitor
// is always the second-to-last entry, and the first entry can be forged by any caller.
// x-azure-clientip / x-azure-socketip never arrive (App Insights, 747 requests), and
// x-real-ip / client-ip / cf-connecting-ip are plain client headers here, so none are trusted.
const PLATFORM_ENTRIES = 2;

function stripPort(raw) {
    let ip = String(raw || '').trim();
    const bracketed = ip.match(/^\[([^\]]+)\](?::\d+)?$/);           // [2001:db8::1]:443
    if (bracketed) ip = bracketed[1];
    else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) ip = ip.slice(0, ip.lastIndexOf(':')); // 1.2.3.4:5678
    ip = ip.replace(/%.*$/, '');                                    // fe80::1%eth0 zone id
    const mapped = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i); // IPv4-mapped IPv6
    if (mapped) ip = mapped[1];
    return ip;
}

// Meta can only match a routable address; a private or reserved one would just be shared noise.
function isPublic(ip) {
    const family = net.isIP(ip);
    if (family === 4) {
        const [a, b] = ip.split('.').map(Number);
        return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
            (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168));
    }
    if (family === 6) {
        const l = ip.toLowerCase();
        return !(l === '::' || l === '::1' || /^f[cd]/.test(l) || /^fe[89ab]/.test(l) || /^ff/.test(l));
    }
    return false;
}

// Returns the visitor's public IP without port, or '' when none can be trusted.
module.exports = function clientIp(headers) {
    const entries = String((headers && headers['x-forwarded-for']) || '')
        .split(',').map(s => s.trim()).filter(Boolean);
    if (!entries.length) return '';
    // Fewer entries than the platform adds means a different hop layout (e.g. local func host):
    // fall back to the only entry there is.
    const raw = entries.length >= PLATFORM_ENTRIES ? entries[entries.length - PLATFORM_ENTRIES] : entries[0];
    const ip = stripPort(raw);
    return isPublic(ip) ? ip : '';
};

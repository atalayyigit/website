const crypto = require('crypto');
const https = require('https');

function safeJson(obj) {
    try { return JSON.stringify(obj); } catch (e) { return '{}'; }
}

function postJson(host, path, payload) {
    return new Promise((resolve) => {
        const data = safeJson(payload);
        const options = {
            host: host,
            path: path,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(data)
            },
            timeout: 8000
        };

        // Settle exactly once, whichever of end / error / timeout comes first.
        let settled = false;
        const done = (result) => { if (!settled) { settled = true; resolve(result); } };
        const fail = (err) => done({ status: 0, body: { error: (err && err.message) || 'Request failed' } });

        const req = https.request(options, (res) => {
            let chunks = '';
            res.on('data', (c) => { chunks += c; });
            res.on('end', () => {
                let parsed;
                try { parsed = JSON.parse(chunks); } catch (e) { parsed = { raw: chunks }; }
                done({ status: res.statusCode, body: parsed });
            });
            // A reset or the 8s timeout AFTER the response started is emitted on `res`, not
            // `req`. Without this listener that 'error' is uncaught and crashes the worker
            // (and 'end' never fires, so the promise would hang).
            res.on('error', fail);
        });

        req.on('timeout', () => {
            req.destroy(new Error('Request timeout'));
        });
        req.on('error', fail);

        req.write(data);
        req.end();
    });
}

// ---- Request hygiene (Phase 2) -------------------------------------------------------
// The page calls this endpoint same-origin. Browsers attach an Origin header to POSTs, so a
// foreign site's page can be refused here; a non-browser client can still forge it, so this
// is one layer, not authentication.
// Production host confirmed from Azure deploy 49088432435. PR previews use
// <site>-<number>.<region>.<stamp>.azurestaticapps.net. Other tenants are unrelated.
const ALLOWED_ORIGIN_RE = /^https:\/\/(?:(?:www\.)?lunasoft\.com\.tr|lemon-cliff-05ba2b903(?:-[1-9]\d*(?:\.[a-z0-9-]+)?)?\.6\.azurestaticapps\.net)$/;
const MAX_BODY_BYTES = 8 * 1024;
// Query keys that may reach Meta in event_source_url. Everything else (and the #fragment) is
// dropped before forwarding. fbc is derived from the raw URL first, so attribution is unchanged.
const URL_KEEP_RE = /^(?:utm_(?:source|medium|campaign|content|id)|lang)$/;
// custom_data keys the pages actually send (content_name/location/lang/wrong_store/cta/target_lang).
const CUSTOM_KEYS = ['content_name', 'location', 'lang', 'wrong_store', 'cta', 'target_lang'];
// Per-instance soft limit. Generous on purpose: many mobile users share one carrier IP (CGNAT).
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX = 120;
const rateLimited = require('./rate-limit')(RATE_MAX, RATE_WINDOW_MS, 5000);

function cleanSourceUrl(raw) {
    try {
        const u = new URL(String(raw || ''));
        if (!ALLOWED_ORIGIN_RE.test(u.origin) || u.protocol !== 'https:' || u.username || u.password) return '';
        const keep = new URLSearchParams();
        for (const [k, v] of u.searchParams) { if (URL_KEEP_RE.test(k) && v.length <= 500) keep.append(k, v); }
        const q = keep.toString();
        return u.origin + u.pathname + (q ? '?' + q : '');
    } catch (e) { return ''; }
}

function cleanCustomData(cd) {
    if (!cd || typeof cd !== 'object' || Array.isArray(cd)) return null;
    const out = {};
    for (const k of CUSTOM_KEYS) {
        const v = cd[k];
        if (typeof v === 'boolean') out[k] = v;
        else if (typeof v === 'string' && v.length > 0) out[k] = v.slice(0, 64);
    }
    return Object.keys(out).length ? out : null;
}

function shortString(v, max) {
    return (typeof v === 'string' && v.length > 0 && v.length <= max) ? v : '';
}

module.exports = async function (context, req) {
    const origin = String((req.headers && req.headers.origin) || '');
    const originAllowed = !origin || ALLOWED_ORIGIN_RE.test(origin);
    const corsHeaders = { 'Content-Type': 'application/json', 'Vary': 'Origin', 'Cache-Control': 'no-store' };
    const started = Date.now();
    let acceptedEvent = null;
    if (origin && originAllowed) {
        corsHeaders['Access-Control-Allow-Origin'] = origin;
        corsHeaders['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
        corsHeaders['Access-Control-Allow-Headers'] = 'Content-Type';
    }

    function reply(status, body) {
        // One outcome per POST, without URL, IP, user or event identifiers.
        if (req.method === 'POST') {
            context.log('[CAPI] result', {
                status, event: acceptedEvent, durationMs: Math.max(0, Date.now() - started)
            });
        }
        context.res = {
            status: status,
            headers: corsHeaders,
            body: body
        };
    }

    try {
        if (req.method === 'OPTIONS') {
            reply(originAllowed ? 204 : 403, '');
            return;
        }
        if (!originAllowed) {
            context.log.warn('[CAPI] Rejected origin');
            reply(403, { error: 'Forbidden' });
            return;
        }
        // TEMPORARY PREVIEW DIAGNOSTIC (never merged): describes each X-Forwarded-For entry by
        // family, port, address class and whether its SHA-256 matches a hash the tester supplied.
        // No raw IP is logged or returned, and the request ends here: nothing reaches Meta.
        const diagHashes = String(req.headers['x-luna-ip-diag'] || '').split(',').map(s => s.trim()).filter(h => /^[0-9a-f]{64}$/.test(h));
        if (diagHashes.length) {
            const entries = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
            const describe = (raw) => {
                let ip = raw, port = false;
                const b = ip.match(/^\[(.+)\]:(\d+)$/);
                if (b) { ip = b[1]; port = true; }
                else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip)) { ip = ip.split(':')[0]; port = true; }
                let family = 'invalid', cls = 'invalid';
                const m = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
                if (m) {
                    family = 'v4';
                    const [a, c] = [+m[1], +m[2]];
                    cls = a === 10 || (a === 172 && c >= 16 && c <= 31) || (a === 192 && c === 168) ? 'private'
                        : a === 100 && c >= 64 && c <= 127 ? 'cgnat'
                        : a === 127 ? 'loopback' : a === 169 && c === 254 ? 'linklocal' : 'public';
                } else if (ip.includes(':') && /^[0-9a-f:.]+$/i.test(ip)) {
                    family = 'v6';
                    const l = ip.toLowerCase();
                    cls = l === '::1' ? 'loopback' : /^f[cd]/.test(l) ? 'ula' : /^fe[89ab]/.test(l) ? 'linklocal' : 'public';
                }
                const h = crypto.createHash('sha256').update(ip).digest('hex');
                return { family, port, cls, match: diagHashes.indexOf(h) };
            };
            context.log('[CAPI] ip-diag', JSON.stringify({ count: entries.length, entries: entries.map(describe),
                hasAzureClientIp: !!req.headers['x-azure-clientip'], hasAzureSocketIp: !!req.headers['x-azure-socketip'],
                hasXRealIp: !!req.headers['x-real-ip'], hasClientIp: !!req.headers['client-ip'] }));
            reply(200, { count: entries.length, entries: entries.map(describe) });
            return;
        }
        const rawLen = typeof req.rawBody === 'string' ? Buffer.byteLength(req.rawBody)
            : (typeof req.body === 'string' ? Buffer.byteLength(req.body) : Buffer.byteLength(safeJson(req.body || {})));
        if (rawLen > MAX_BODY_BYTES) {
            reply(413, { error: 'Payload too large' });
            return;
        }

        const PIXEL_ID = process.env.META_PIXEL_ID;
        const ACCESS_TOKEN = process.env.META_ACCESS_TOKEN;

        if (!PIXEL_ID || !ACCESS_TOKEN) {
            context.log.error('[CAPI] Missing env vars', { hasPixelId: !!PIXEL_ID, hasToken: !!ACCESS_TOKEN });
            reply(500, { error: 'Server error' });
            return;
        }

        let body = req.body;
        if (typeof body === 'string') {
            try { body = JSON.parse(body); } catch (e) { body = {}; }
        }
        body = body || {};

        function pickFirstIp(h) {
            if (!h) return '';
            var ip = String(h).split(',')[0].trim();
            // KRITIK: Azure x-forwarded-for IPv4'ü "1.2.3.4:56789" (port'lu) verir.
            // Meta port'lu string'i GEÇERSIZ IP sayıp sessizce düşürür → EMQ'da IP hiç
            // görünmez. Port'u ayıkla.
            var v6 = ip.match(/^\[(.+)\]:\d+$/);                 // [2001:db8::1]:443
            if (v6) return v6[1];
            if (ip.indexOf('.') !== -1 && (ip.match(/:/g) || []).length === 1) {
                return ip.split(':')[0];                          // 1.2.3.4:5678 -> 1.2.3.4
            }
            return ip;                                            // düz IPv4 veya bare IPv6
        }
        const clientIp =
            pickFirstIp(req.headers['x-forwarded-for']) ||
            pickFirstIp(req.headers['x-azure-clientip']) ||
            pickFirstIp(req.headers['x-azure-socketip']) ||
            pickFirstIp(req.headers['x-real-ip']) ||
            pickFirstIp(req.headers['client-ip']) ||
            pickFirstIp(req.headers['cf-connecting-ip']) ||
            '';

        // TEŞHİS (geçici): hangi IP başlığı platform tarafından yazılıyor? IP'nin kendisi
        // loglanmaz — sadece yapı. Birkaç gün sonra Azure loglarına bakıp doğru başlığa geçilecek:
        // x-azure-clientip her zaman XFF'nin SON elemanına eşitse platform sona ekliyor demektir
        // (en soldaki eleman istemci tarafından taklit edilebilir). Karar verilince kaldır.
        try {
            const xffParts = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
            const az = pickFirstIp(req.headers['x-azure-clientip']);
            const sock = pickFirstIp(req.headers['x-azure-socketip']);
            const first = xffParts.length ? pickFirstIp(xffParts[0]) : '';
            const last = xffParts.length ? pickFirstIp(xffParts[xffParts.length - 1]) : '';
            // Sadece xffCount >= 2 olan satırlar karar verdirir (tek elemanda first === last).
            context.log('[CAPI] ip-headers', {
                xffCount: xffParts.length,
                hasAzureClientIp: !!az,
                azureEqualsXffFirst: !!az && az === first,
                azureEqualsXffLast: !!az && az === last,
                hasAzureSocketIp: !!sock,
                socketEqualsXffFirst: !!sock && sock === first,
                socketEqualsXffLast: !!sock && sock === last,
                socketEqualsAzureClientIp: !!sock && sock === az,
                chosenIsIpv6: clientIp.indexOf(':') !== -1
            });
        } catch (e) { /* teşhis asla isteği bozmasın */ }

        if (rateLimited(clientIp)) {
            context.log.warn('[CAPI] Rate limited');
            reply(429, { error: 'Too many requests' });
            return;
        }

        // Browser event_time'ı tercih et — yoksa server time. Match kalitesi için kritik.
        // Meta 7 günden eski / 1 dk'dan ileri event_time'ı TÜM isteği reddeder. Bozuk cihaz
        // saati veya ms-ölçekli değer gelirse server zamanına düş (güvenli pencere: 6 gün).
        const now = Math.floor(Date.now() / 1000);
        let eventTime = Math.floor(Number(body.event_time) || 0);
        if (!eventTime || eventTime > now + 60 || eventTime < now - 6 * 24 * 3600) {
            eventTime = now;
        }

        // Sadece bilinen event'lere izin ver — anonim /api/capi endpoint'ine sahte 'Lead'
        // basıp optimizasyon sinyalini zehirlemeyi engeller. Yeni event eklersen buraya da ekle.
        const ALLOWED_EVENTS = ['PageView', 'Lead', 'AppStoreClick', 'GooglePlayClick', 'AutoRedirect', 'ViewContent'];
        const eventName = ALLOWED_EVENTS.indexOf(body.event_name) !== -1 ? body.event_name : null;
        if (!eventName) {
            context.log.warn('[CAPI] Rejected unknown event_name');
            reply(400, { error: 'Unsupported event_name' });
            return;
        }

        acceptedEvent = eventName;
        const eventPayload = {
            event_name: eventName,
            event_time: eventTime,
            event_source_url: cleanSourceUrl(body.url),
            action_source: 'website',
            event_id: (/^[A-Za-z0-9_.:-]{1,100}$/.test(String(body.event_id || '')) ? String(body.event_id) : ('srv_' + Date.now())),
            user_data: {
                client_user_agent: String(req.headers['user-agent'] || '').slice(0, 512)
            }
        };

        // Boş/eksik IP GÖNDERME — Meta boş string'i geçersiz sayar; varsa ekle.
        if (clientIp) eventPayload.user_data.client_ip_address = clientIp;

        if (shortString(body.email, 254)) {
            const h = crypto.createHash('sha256').update(String(body.email).toLowerCase().trim()).digest('hex');
            eventPayload.user_data.em = [h];
        }
        // fbc/fbp Meta'ya HAM gider (hash'lenmez) ama formatı fb.N.timestamp.value olmalı —
        // bozuk cookie değerini Meta düşürür, göndermeyelim.
        const fbc = shortString(body.fbc, 600);
        if (fbc && /^fb\.\d\.\d+\..+/.test(fbc)) eventPayload.user_data.fbc = fbc;
        // Cookie gelmediyse (engellenmiş/silinmiş) ama sayfa URL'inde fbclid varsa fbc'yi burada
        // kur — Meta, cookie olmadan fb.1.<ms>.<fbclid> biçimini kabul ediyor. Reklam tıklaması
        // eşleşmesi (EMQ'nun en güçlü anonim anahtarı) böylece kaybolmaz.
        if (eventPayload.event_source_url && !eventPayload.user_data.fbc) {
            const m = String(body.url || '').split('#', 1)[0].match(/[?&]fbclid=([A-Za-z0-9_\-]{1,500})(?:[&#]|$)/);
            // creationTime = sunucunun isteği aldığı an (ms): her zaman tıklamadan SONRA, asla
            // gelecekte değil — cihaz saati kaymış olsa bile. Meta'nın Param Builder'ı da böyle yapar.
            if (m) eventPayload.user_data.fbc = 'fb.1.' + Date.now() + '.' + m[1];
        }
        const fbp = shortString(body.fbp, 200);
        if (fbp && /^fb\.\d\.\d+\..+/.test(fbp)) eventPayload.user_data.fbp = fbp;

        // external_id — Meta'nın güçlü dedup anahtarı (Harici Kod). SHA-256'lı.
        // toLowerCase: browser Advanced Matching küçük harfe çevirip hash'liyor; aynı normalize.
        if (shortString(body.external_id, 100)) {
            const eidHash = crypto.createHash('sha256')
                .update(String(body.external_id).toLowerCase().trim())
                .digest('hex');
            eventPayload.user_data.external_id = [eidHash];
        }

        const customData = cleanCustomData(body.custom_data);
        if (customData) eventPayload.custom_data = customData;

        // access_token URL yerine POST body'sinde — URL'ler Azure/proxy loglarına düşer.
        // body.test_event_code is deliberately ignored. Meta does NOT drop test-coded events —
        // they still count for targeting/measurement — so ?meta_test QA sessions on the live
        // page were polluting production data. Older cached pages may still send it.
        const requestBody = { data: [eventPayload], access_token: ACCESS_TOKEN };

        // Graph API versiyonu env'den override edilebilir; v18.0 (2023) EOL — güncel sürüme taşındı.
        // En güncel sürümü Meta changelog'dan teyit edip META_GRAPH_VERSION ile ayarla.
        const GRAPH_VERSION = process.env.META_GRAPH_VERSION || 'v21.0';
        const path = `/${GRAPH_VERSION}/${PIXEL_ID}/events`;
        const result = await postJson('graph.facebook.com', path, requestBody);

        const metaErr = result.body && result.body.error;
        if (result.status >= 200 && result.status < 300 && !metaErr) {
            reply(200, result.body);
        } else {
            // Yapısal hata logu — Azure'da kod 190 (token geçersiz/öldü) veya 200 (izin) için
            // alarm kur. Banlanan hesapla bağlı token ölürse browser pixel çalışmaya devam
            // ettiği için tek görünür sinyal BU log olur.
            context.log.error('[CAPI] Meta error', {
                status: result.status,
                code: metaErr && metaErr.code,
                subcode: metaErr && metaErr.error_subcode,
                fbtrace_id: metaErr && metaErr.fbtrace_id
            });
            // Details stay in the log above; this endpoint is anonymous, so callers only get a
            // generic error (the page ignores the response body anyway).
            reply(result.status >= 400 ? result.status : 502, { error: 'Upstream error' });
        }
    } catch (err) {
        context.log.error('[CAPI] Unhandled error');
        reply(500, { error: 'Server error' });
    }
};

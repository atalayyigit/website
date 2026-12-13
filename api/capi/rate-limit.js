'use strict';

// Fixed windows in insertion order. Expire only the oldest buckets; no full
// scan per request. This is per worker, not a distributed rate limit.
module.exports = function createLimiter(limit, windowMs, capacity, clock = Date.now) {
    const windows = new Map();
    return function rateLimited(key) {
        if (!key) return false;
        const now = clock();
        while (windows.size) {
            const first = windows.keys().next().value;
            if (now - windows.get(first).start <= windowMs) break;
            windows.delete(first);
        }
        let bucket = windows.get(key);
        if (!bucket) {
            if (windows.size >= capacity) windows.delete(windows.keys().next().value);
            bucket = { start: now, hits: 0 };
            windows.set(key, bucket);
        }
        return ++bucket.hits > limit;
    };
};

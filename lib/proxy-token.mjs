import crypto from 'crypto';

const DEFAULT_TOKEN_TTL_MS = 5 * 60 * 1000;

function getHeader(headers, name) {
    if (!headers) return null;
    if (typeof headers.get === 'function') {
        return headers.get(name);
    }
    const lower = name.toLowerCase();
    const val = headers[lower] ?? headers[name];
    return Array.isArray(val) ? val[0] : (val || null);
}

function getSigningSecret() {
    const envSecret = process.env.PROXY_SIGNING_SECRET;
    if (envSecret && envSecret.length >= 16) {
        return envSecret;
    }

    if (process.env.VERCEL) {
        const err = new Error('Server signing secret is not configured.');
        err.statusCode = 500;
        throw err;
    }

    if (!globalThis.__meshyLocalProxySecret) {
        globalThis.__meshyLocalProxySecret = crypto.randomBytes(32).toString('hex');
    }
    return globalThis.__meshyLocalProxySecret;
}

/**
 * Mints a short-lived HMAC-SHA256 token bound to a specific validated modelUrl.
 *
 * @param {string} modelUrl
 * @param {number} [ttlMs]
 * @returns {string}
 */
export function signProxyUrlToken(modelUrl, ttlMs = DEFAULT_TOKEN_TTL_MS) {
    const expiresAt = Date.now() + ttlMs;
    const payload = `${expiresAt}\n${modelUrl}`;
    const sig = crypto
        .createHmac('sha256', getSigningSecret())
        .update(payload)
        .digest('base64url');
    return `${expiresAt}.${sig}`;
}

/**
 * Verifies a short-lived proxy token matches the requested modelUrl and is not expired.
 *
 * @param {string} modelUrl
 * @param {string | null | undefined} token
 */
export function verifyProxyUrlToken(modelUrl, token) {
    if (!token || typeof token !== 'string') {
        const err = new Error('Missing proxy authorization token. Please re-extract the link.');
        err.statusCode = 403;
        throw err;
    }

    const dotIndex = token.indexOf('.');
    if (dotIndex <= 0) {
        const err = new Error('Malformed proxy authorization token.');
        err.statusCode = 403;
        throw err;
    }

    const expRaw = token.slice(0, dotIndex);
    const sigRaw = token.slice(dotIndex + 1);
    const expiresAt = Number(expRaw);

    if (!Number.isSafeInteger(expiresAt) || !sigRaw) {
        const err = new Error('Invalid proxy authorization token.');
        err.statusCode = 403;
        throw err;
    }

    if (Date.now() > expiresAt) {
        const err = new Error('Download token expired. Please extract the model link again.');
        err.statusCode = 403;
        throw err;
    }

    const expectedSig = crypto
        .createHmac('sha256', getSigningSecret())
        .update(`${expiresAt}\n${modelUrl}`)
        .digest('base64url');

    const providedBuf = Buffer.from(sigRaw, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');

    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
        const err = new Error('Invalid proxy authorization signature.');
        err.statusCode = 403;
        throw err;
    }
}

/**
 * Rejects cross-origin browser requests to prevent hotlinking or third-party site abuse.
 *
 * @param {Headers | Record<string, string | string[]>} headers
 * @param {string | null | undefined} expectedHost
 */
export function assertSameOriginRequest(headers, expectedHost) {
    const fetchSite = getHeader(headers, 'sec-fetch-site');
    if (fetchSite && !['same-origin', 'same-site', 'none'].includes(fetchSite.toLowerCase())) {
        const err = new Error('Cross-origin requests are not permitted.');
        err.statusCode = 403;
        throw err;
    }

    const origin = getHeader(headers, 'origin');
    const host = expectedHost || getHeader(headers, 'x-forwarded-host') || getHeader(headers, 'host');
    if (origin && host) {
        let originHost;
        try {
            originHost = new URL(origin).host;
        } catch {
            const err = new Error('Invalid request Origin header.');
            err.statusCode = 403;
            throw err;
        }
        if (originHost !== host) {
            const err = new Error('Cross-origin requests are not permitted.');
            err.statusCode = 403;
            throw err;
        }
    }
}

/**
 * Attaches a short-lived signed proxy token and URL to extracted model metadata.
 *
 * @param {{ modelUrl: string, [key: string]: any }} metadata
 */
export function attachProxyAuthMetadata(metadata) {
    const proxyToken = signProxyUrlToken(metadata.modelUrl);
    const proxyUrl = `/api/proxy-meshy?modelUrl=${encodeURIComponent(metadata.modelUrl)}&token=${encodeURIComponent(proxyToken)}`;
    return {
        ...metadata,
        proxyToken,
        proxyUrl
    };
}

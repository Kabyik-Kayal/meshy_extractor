import { assertSameOriginRequest, verifyProxyUrlToken } from './proxy-token.mjs';

/**
 * Validates that a model URL targets Meshy's signed CDN model path to prevent SSRF/open-proxy abuse.
 *
 * @param {string} rawUrl
 * @returns {string}
 */
export function validateMeshyCdnUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') {
        const err = new Error('Missing modelUrl parameter.');
        err.statusCode = 400;
        throw err;
    }

    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        const err = new Error('Invalid modelUrl parameter.');
        err.statusCode = 400;
        throw err;
    }

    if (
        parsed.protocol !== 'https:' ||
        parsed.hostname !== 'api.meshy.ai' ||
        !parsed.pathname.startsWith('/misc/cdn-models/')
    ) {
        const err = new Error('Forbidden modelUrl host or path.');
        err.statusCode = 403;
        throw err;
    }

    return parsed.toString();
}

/**
 * Validates origin, signed proxy token, and Meshy CDN target, then fetches a streaming Response.
 *
 * @param {string} rawUrl
 * @param {{ token?: string | null, headers?: Headers | Record<string, string | string[]>, host?: string | null }} [options]
 * @returns {Promise<{ upstream: Response, contentLength: string | null }>}
 */
export async function fetchMeshyCdnResponse(rawUrl, options = {}) {
    assertSameOriginRequest(options.headers, options.host);
    const validatedUrl = validateMeshyCdnUrl(rawUrl);
    verifyProxyUrlToken(validatedUrl, options.token);

    const upstream = await fetch(validatedUrl, {
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            'Origin': 'https://www.meshy.ai',
            'Referer': 'https://www.meshy.ai/'
        },
        signal: AbortSignal.timeout(45000)
    });

    if (!upstream.ok || !upstream.body) {
        const err = new Error(`Upstream CDN returned HTTP ${upstream.status} ${upstream.statusText}`);
        err.statusCode = upstream.status === 403 || upstream.status === 404 ? upstream.status : 502;
        throw err;
    }

    return {
        upstream,
        contentLength: upstream.headers.get('content-length')
    };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSignature, sanitizeGlbFilename, MESHY_HOSTNAME } from '../public/shared/signature.js';
import { normalizeMeshyUrl } from '../lib/extractor.mjs';
import { validateMeshyCdnUrl } from '../lib/meshy-proxy.mjs';
import {
    signProxyUrlToken,
    verifyProxyUrlToken,
    assertSameOriginRequest,
    attachProxyAuthMetadata
} from '../lib/proxy-token.mjs';

const SAMPLE_CDN_URL = 'https://api.meshy.ai/misc/cdn-models/test-id/tasks/task-1/output/model.meshy?sign=123-abc';

test('computeSignature returns deterministic 16-char lowercase hex', () => {
    const sig1 = computeSignature(MESHY_HOSTNAME, 1700000000000);
    const sig2 = computeSignature(MESHY_HOSTNAME, 1700000000000);
    const sig3 = computeSignature(MESHY_HOSTNAME, 1700000000001);

    assert.equal(sig1, sig2);
    assert.notEqual(sig1, sig3);
    assert.match(sig1, /^[0-9a-f]{16}$/);
});

test('sanitizeGlbFilename strips extensions and unsafe chars', () => {
    assert.equal(sanitizeGlbFilename('ISRO Astronaut'), 'ISRO_Astronaut.glb');
    assert.equal(sanitizeGlbFilename('model.meshy'), 'model.glb');
    assert.equal(sanitizeGlbFilename('cool/model.glb'), 'cool_model.glb');
    assert.equal(sanitizeGlbFilename('///'), 'meshy-model.glb');
    assert.equal(sanitizeGlbFilename(''), 'meshy-model.glb');
});

test('normalizeMeshyUrl handles short codes, CDN URLs, and strips tracking params', () => {
    assert.equal(normalizeMeshyUrl('vV2Ez7'), 'https://www.meshy.ai/s/vV2Ez7');
    assert.equal(normalizeMeshyUrl(SAMPLE_CDN_URL), SAMPLE_CDN_URL);

    const dirty = 'https://www.meshy.ai/3d-models/abc?utm_source=meshy&utm_medium=referral&share_type=3d-models&ref=foo';
    assert.equal(normalizeMeshyUrl(dirty), 'https://www.meshy.ai/3d-models/abc?share_type=3d-models');

    assert.throws(() => normalizeMeshyUrl(''));
});

test('validateMeshyCdnUrl allows only Meshy HTTPS CDN model paths', () => {
    assert.equal(validateMeshyCdnUrl(SAMPLE_CDN_URL), SAMPLE_CDN_URL);
    assert.throws(() => validateMeshyCdnUrl(''), { statusCode: 400 });
    assert.throws(() => validateMeshyCdnUrl('not-a-url'), { statusCode: 400 });
    assert.throws(() => validateMeshyCdnUrl('http://api.meshy.ai/misc/cdn-models/x'), { statusCode: 403 });
    assert.throws(() => validateMeshyCdnUrl('https://evil.example.com/misc/cdn-models/x'), { statusCode: 403 });
    assert.throws(() => validateMeshyCdnUrl('https://api.meshy.ai/other/path'), { statusCode: 403 });
});

test('proxy token signing binds to modelUrl and rejects tampering/expiry', () => {
    const token = signProxyUrlToken(SAMPLE_CDN_URL, 60_000);
    assert.doesNotThrow(() => verifyProxyUrlToken(SAMPLE_CDN_URL, token));

    assert.throws(() => verifyProxyUrlToken(SAMPLE_CDN_URL, null), { statusCode: 403 });
    assert.throws(() => verifyProxyUrlToken(SAMPLE_CDN_URL, 'badtoken'), { statusCode: 403 });
    assert.throws(() => verifyProxyUrlToken(SAMPLE_CDN_URL + 'x', token), { statusCode: 403 });

    const expired = signProxyUrlToken(SAMPLE_CDN_URL, -1000);
    assert.throws(() => verifyProxyUrlToken(SAMPLE_CDN_URL, expired), { statusCode: 403 });

    const enriched = attachProxyAuthMetadata({ title: 'Demo', modelUrl: SAMPLE_CDN_URL });
    assert.ok(enriched.proxyToken);
    assert.ok(enriched.proxyUrl.startsWith('/api/proxy-meshy?modelUrl='));
});

test('assertSameOriginRequest allows same-origin and blocks cross-origin requests', () => {
    assert.doesNotThrow(() => assertSameOriginRequest(new Headers({
        host: 'meshy-extractor.vercel.app',
        origin: 'https://meshy-extractor.vercel.app',
        'sec-fetch-site': 'same-origin'
    }), 'meshy-extractor.vercel.app'));

    assert.throws(() => assertSameOriginRequest(new Headers({
        'sec-fetch-site': 'cross-site'
    }), 'meshy-extractor.vercel.app'), { statusCode: 403 });

    assert.throws(() => assertSameOriginRequest(new Headers({
        origin: 'https://evil.example.com'
    }), 'meshy-extractor.vercel.app'), { statusCode: 403 });

    assert.throws(() => assertSameOriginRequest({
        origin: 'not-a-valid-origin'
    }, 'meshy-extractor.vercel.app'), { statusCode: 403 });
});

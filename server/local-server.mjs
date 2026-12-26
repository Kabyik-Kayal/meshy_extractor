import express from 'express';
import path from 'path';
import os from 'os';
import fs from 'fs';
import crypto from 'crypto';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import { decryptInWorker } from '../lib/decrypter.mjs';
import { extractMeshyMetadata } from '../lib/extractor.mjs';
import { fetchMeshyCdnResponse, validateMeshyCdnUrl } from '../lib/meshy-proxy.mjs';
import { assertSameOriginRequest, attachProxyAuthMetadata } from '../lib/proxy-token.mjs';
import { sanitizeGlbFilename } from '../public/shared/signature.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const app = express();
const PORT = process.env.PORT || 3000;

// Disk-backed cache directory in OS temp storage (keeps Node RSS low on 512MB hosts)
const CACHE_DIR = path.join(os.tmpdir(), 'meshy-extractor-cache');
const MAX_CACHE_ITEMS = 4;
const MAX_CACHE_BYTES = 250 * 1024 * 1024;
const CACHE_TTL = 15 * 60 * 1000;

function initCacheDir() {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    for (const file of fs.readdirSync(CACHE_DIR)) {
        try {
            fs.unlinkSync(path.join(CACHE_DIR, file));
        } catch {
            // Ignore cleanup failure
        }
    }
}
initCacheDir();

app.use(express.json());
app.use(express.static(PUBLIC_DIR));

const modelCache = new Map();
const inFlightJobs = new Map();

function safeUnlink(filePath) {
    if (!filePath) return;
    fs.unlink(filePath, () => {});
}

function getTotalCachedBytes() {
    let total = 0;
    for (const entry of modelCache.values()) {
        total += entry.sizeBytes || 0;
    }
    return total;
}

function evictCacheEntry(key) {
    const entry = modelCache.get(key);
    if (!entry) return;
    modelCache.delete(key);
    safeUnlink(entry.filePath);
}

function setCache(key, data) {
    if (modelCache.has(key)) {
        evictCacheEntry(key);
    }

    while (modelCache.size >= MAX_CACHE_ITEMS || (getTotalCachedBytes() + data.sizeBytes > MAX_CACHE_BYTES && modelCache.size > 0)) {
        const oldestKey = modelCache.keys().next().value;
        evictCacheEntry(oldestKey);
    }

    modelCache.set(key, { ...data, timestamp: Date.now() });
}

function getCache(key) {
    const cached = modelCache.get(key);
    if (!cached) return null;
    if (Date.now() - cached.timestamp > CACHE_TTL || !fs.existsSync(cached.filePath)) {
        evictCacheEntry(key);
        return null;
    }
    return cached;
}

async function resolveValidatedModelUrl(modelUrl, shareUrl) {
    if (modelUrl) {
        return { modelUrl: validateMeshyCdnUrl(modelUrl), title: null };
    }
    if (shareUrl && typeof shareUrl === 'string') {
        const meta = await extractMeshyMetadata(shareUrl);
        return { modelUrl: validateMeshyCdnUrl(meta.modelUrl), title: meta.title || null };
    }
    const err = new Error('Missing model URL or share link.');
    err.statusCode = 400;
    throw err;
}

async function ensureDecryptedCacheFile(targetModelUrl, title) {
    const cached = getCache(targetModelUrl);
    if (cached) {
        return {
            ...cached,
            decryptionTimeSec: '0.00'
        };
    }

    if (inFlightJobs.has(targetModelUrl)) {
        return inFlightJobs.get(targetModelUrl);
    }

    const job = (async () => {
        const hash = crypto.createHash('sha256').update(targetModelUrl).digest('hex').slice(0, 24);
        const outputPath = path.join(CACHE_DIR, `${hash}-${Date.now()}.glb`);

        const { sizeBytes, decryptionTimeSec } = await decryptInWorker({
            modelUrl: targetModelUrl,
            outputPath
        });

        const entry = {
            filePath: outputPath,
            sizeBytes,
            title: title || 'model'
        };
        setCache(targetModelUrl, entry);

        return {
            ...entry,
            decryptionTimeSec
        };
    })();

    inFlightJobs.set(targetModelUrl, job);
    try {
        return await job;
    } finally {
        inFlightJobs.delete(targetModelUrl);
    }
}

app.get('/api/health', (req, res) => {
    res.json({
        status: 'ok',
        service: 'meshy-extractor-server',
        timestamp: new Date().toISOString()
    });
});

app.post('/api/extract', async (req, res) => {
    try {
        assertSameOriginRequest(req.headers, req.headers.host);
        const { url } = req.body || {};
        if (!url || typeof url !== 'string') {
            return res.status(400).json({ error: 'Please provide a valid Meshy shareable link or code.' });
        }

        const metadata = await extractMeshyMetadata(url);
        res.json({
            success: true,
            data: attachProxyAuthMetadata(metadata)
        });
    } catch (err) {
        const status = err.statusCode || 500;
        console.error('Error in /api/extract:', err.message);
        res.status(status).json({
            error: err.message || 'Failed to extract model details from the provided link.'
        });
    }
});

app.get('/api/proxy-meshy', async (req, res) => {
    try {
        const { modelUrl, token } = req.query;
        const { upstream, contentLength } = await fetchMeshyCdnResponse(modelUrl, {
            token,
            headers: req.headers,
            host: req.headers.host
        });

        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'private, no-store');
        if (contentLength) {
            res.setHeader('Content-Length', contentLength);
        }

        Readable.fromWeb(upstream.body).pipe(res);
    } catch (err) {
        const status = err.statusCode || 500;
        if (!res.headersSent) {
            res.status(status).json({
                error: err.message || 'Failed to proxy encrypted model payload.'
            });
        }
    }
});

// Legacy server-side decryption routes (kept for local/self-hosted API compatibility, SSRF-guarded)
app.post('/api/process', async (req, res) => {
    try {
        assertSameOriginRequest(req.headers, req.headers.host);
        const { url, modelUrl, title } = req.body || {};
        const resolved = await resolveValidatedModelUrl(modelUrl, url);
        const finalTitle = title || resolved.title || 'model';
        const result = await ensureDecryptedCacheFile(resolved.modelUrl, finalTitle);

        res.json({
            success: true,
            sizeBytes: result.sizeBytes,
            sizeFormatted: (result.sizeBytes / (1024 * 1024)).toFixed(2) + ' MB',
            decryptionTimeSec: result.decryptionTimeSec,
            downloadUrl: `/api/download?modelUrl=${encodeURIComponent(resolved.modelUrl)}&name=${encodeURIComponent(finalTitle)}`,
            streamUrl: `/api/model-stream?modelUrl=${encodeURIComponent(resolved.modelUrl)}`
        });
    } catch (err) {
        const status = err.statusCode || 500;
        console.error('Error in /api/process:', err.message);
        res.status(status).json({
            error: err.message || 'Failed to download and decrypt 3D model.'
        });
    }
});

app.get('/api/model-stream', async (req, res) => {
    try {
        assertSameOriginRequest(req.headers, req.headers.host);
        const { modelUrl, url } = req.query;
        const resolved = await resolveValidatedModelUrl(modelUrl, url);
        const result = await ensureDecryptedCacheFile(resolved.modelUrl, 'model');

        res.setHeader('Content-Type', 'model/gltf-binary');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.sendFile(result.filePath, (err) => {
            if (err && !res.headersSent) {
                res.status(500).send('Error streaming 3D model.');
            }
        });
    } catch (err) {
        const status = err.statusCode || 500;
        console.error('Error in /api/model-stream:', err.message);
        res.status(status).send('Error streaming 3D model: ' + err.message);
    }
});

app.get('/api/download', async (req, res) => {
    try {
        assertSameOriginRequest(req.headers, req.headers.host);
        const { modelUrl, url, name } = req.query;
        const resolved = await resolveValidatedModelUrl(modelUrl, url);
        const sanitizedName = sanitizeGlbFilename(name || resolved.title || 'model');
        const result = await ensureDecryptedCacheFile(resolved.modelUrl, sanitizedName);

        res.setHeader('Content-Type', 'model/gltf-binary');
        res.download(result.filePath, sanitizedName, (err) => {
            if (err && !res.headersSent) {
                res.status(500).send('Failed to stream model download.');
            }
        });
    } catch (err) {
        const status = err.statusCode || 500;
        console.error('Error in /api/download:', err.message);
        res.status(status).send('Failed to prepare model download: ' + err.message);
    }
});

app.get('*', (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.use((err, req, res, next) => {
    console.error('Unhandled server error:', err);
    if (res.headersSent) {
        return next(err);
    }
    const status = err.status || 500;
    res.status(status).json({ error: err.message || 'Unexpected server error.' });
});

app.listen(PORT, () => {
    console.log('====================================================');
    console.log('  Meshy AI 3D Extractor Web Server');
    console.log(`  Running at: http://localhost:${PORT}`);
    console.log('====================================================');
});

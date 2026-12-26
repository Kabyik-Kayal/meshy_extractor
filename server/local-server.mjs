import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import os from 'os';
import fs from 'fs';
import crypto from 'crypto';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import { decryptInWorker } from './lib/decrypter.mjs';
import { extractMeshyMetadata } from './lib/extractor.mjs';
import { fetchMeshyCdnResponse } from './lib/meshy-proxy.mjs';
import { assertSameOriginRequest, attachProxyAuthMetadata } from './lib/proxy-token.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Multer memory storage for .meshy file uploads (up to 200MB)
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 200 * 1024 * 1024 }
});

// Lightweight metadata index pointing to cached .glb files on disk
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

/**
 * Resolves a model URL from query/body parameters and ensures a decrypted .glb
 * file is cached on disk, deduplicating concurrent requests for the same URL.
 */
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

/**
 * Health check endpoint
 */
app.get('/api/health', (req, res) => {
    res.json({
        status: 'ok',
        service: 'meshy-extractor-server',
        timestamp: new Date().toISOString()
    });
});

/**
 * Metadata extraction endpoint:
 * Inspects a Meshy share link or code and extracts title, taskId, preview thumbnail, and signed payload URL.
 */
app.post('/api/extract', async (req, res) => {
    try {
        assertSameOriginRequest(req.headers, req.headers.host);
        const { url } = req.body;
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

/**
 * Process / Decrypt endpoint:
 * Fetches the encrypted payload, decrypts it to GLB in an isolated worker, caches on disk, and returns stats.
 */
app.post('/api/process', async (req, res) => {
    try {
        const { url, modelUrl, title } = req.body;
        const targetModelUrl = modelUrl || (url ? (await extractMeshyMetadata(url)).modelUrl : null);

        if (!targetModelUrl) {
            return res.status(400).json({ error: 'Model URL could not be resolved.' });
        }

        const result = await ensureDecryptedCacheFile(targetModelUrl, title);

        res.json({
            success: true,
            sizeBytes: result.sizeBytes,
            sizeFormatted: (result.sizeBytes / (1024 * 1024)).toFixed(2) + ' MB',
            decryptionTimeSec: result.decryptionTimeSec,
            downloadUrl: `/api/download?modelUrl=${encodeURIComponent(targetModelUrl)}&name=${encodeURIComponent(title || 'model')}`,
            streamUrl: `/api/model-stream?modelUrl=${encodeURIComponent(targetModelUrl)}`
        });
    } catch (err) {
        console.error('Error in /api/process:', err.message);
        res.status(500).json({
            error: err.message || 'Failed to download and decrypt 3D model.'
        });
    }
});

/**
 * Streaming encrypted .meshy proxy endpoint for browser-side WASM decryption
 */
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

/**
 * Stream GLB model binary for live 3D viewer or direct fetch
 */
app.get('/api/model-stream', async (req, res) => {
    try {
        const { modelUrl, url } = req.query;
        let targetModelUrl = modelUrl;

        if (!targetModelUrl && url) {
            const meta = await extractMeshyMetadata(url);
            targetModelUrl = meta.modelUrl;
        }

        if (!targetModelUrl) {
            return res.status(400).send('Missing model URL.');
        }

        const result = await ensureDecryptedCacheFile(targetModelUrl, 'model');

        res.setHeader('Content-Type', 'model/gltf-binary');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.sendFile(result.filePath, (err) => {
            if (err && !res.headersSent) {
                res.status(500).send('Error streaming 3D model.');
            }
        });
    } catch (err) {
        console.error('Error in /api/model-stream:', err.message);
        res.status(500).send('Error streaming 3D model: ' + err.message);
    }
});

/**
 * Direct file download attachment endpoint:
 * Downloads the decrypted GLB with Content-Disposition header.
 */
app.get('/api/download', async (req, res) => {
    try {
        const { modelUrl, url, name } = req.query;
        let targetModelUrl = modelUrl;

        let sanitizedName = (name || 'model').replace(/[^a-zA-Z0-9_\-]/g, '_').replace(/_+/g, '_');
        if (!sanitizedName.toLowerCase().endsWith('.glb')) {
            sanitizedName += '.glb';
        }

        if (!targetModelUrl && url) {
            const meta = await extractMeshyMetadata(url);
            targetModelUrl = meta.modelUrl;
            if (!name && meta.title) {
                sanitizedName = meta.title.replace(/[^a-zA-Z0-9_\-]/g, '_').replace(/_+/g, '_') + '.glb';
            }
        }

        if (!targetModelUrl) {
            return res.status(400).send('Missing model URL or link.');
        }

        const result = await ensureDecryptedCacheFile(targetModelUrl, sanitizedName);

        res.setHeader('Content-Type', 'model/gltf-binary');
        res.download(result.filePath, sanitizedName, (err) => {
            if (err && !res.headersSent) {
                res.status(500).send('Failed to stream model download.');
            }
        });
    } catch (err) {
        console.error('Error in /api/download:', err.message);
        res.status(500).send('Failed to prepare model download: ' + err.message);
    }
});

/**
 * Upload and decrypt an existing local .meshy file
 */
app.post('/api/upload-decrypt', upload.single('meshyFile'), async (req, res) => {
    let tempOutputPath = null;
    try {
        if (!req.file || !req.file.buffer) {
            return res.status(400).json({ error: 'Please upload a valid .meshy encrypted file.' });
        }

        const originalName = req.file.originalname || 'uploaded_model.meshy';
        const baseName = path.parse(originalName).name.replace(/[^a-zA-Z0-9_\-]/g, '_');
        const outputFilename = `${baseName || 'decrypted_model'}.glb`;

        const uploadBuffer = req.file.buffer;
        req.file.buffer = null;

        tempOutputPath = path.join(CACHE_DIR, `upload-${crypto.randomUUID()}.glb`);
        await decryptInWorker({
            encryptedBuffer: uploadBuffer,
            outputPath: tempOutputPath
        });

        res.setHeader('Content-Type', 'model/gltf-binary');
        res.download(tempOutputPath, outputFilename, (err) => {
            safeUnlink(tempOutputPath);
            if (err && !res.headersSent) {
                res.status(500).json({ error: 'Failed to stream decrypted file.' });
            }
        });
    } catch (err) {
        safeUnlink(tempOutputPath);
        console.error('Error in /api/upload-decrypt:', err.message);
        res.status(500).json({ error: err.message || 'Failed to decrypt uploaded file.' });
    }
});

// Fallback to index.html for SPA routes
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Ensure API errors always return JSON
app.use((err, req, res, next) => {
    console.error('Unhandled server error:', err);
    if (res.headersSent) {
        return next(err);
    }
    const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
    res.status(status).json({ error: err.message || 'Unexpected server error.' });
});

// Start server
app.listen(PORT, () => {
    console.log(`====================================================`);
    console.log(`  Meshy AI 3D Extractor Web Server`);
    console.log(`  Running at: http://localhost:${PORT}`);
    console.log(`====================================================`);
});

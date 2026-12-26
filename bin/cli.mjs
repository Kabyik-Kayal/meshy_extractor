#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import { decryptMeshyBuffer } from '../lib/decrypter.mjs';
import { extractMeshyMetadata, downloadEncryptedModel } from '../lib/extractor.mjs';
import { sanitizeGlbFilename } from '../public/shared/signature.js';

async function main() {
    const args = process.argv.slice(2);
    if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
        console.log(`
Meshy AI 3D Model Extractor & Decrypter CLI
==========================================
Extracts and decrypts .meshy 3D model containers into glTF 2.0 (.glb).

Usage:
  node bin/cli.mjs <share-url-or-file> [-o output.glb]

Examples:
  node bin/cli.mjs "https://www.meshy.ai/s/vV2Ez7" -o astronaut.glb
  node bin/cli.mjs encrypted_model.meshy -o decrypted.glb
`);
        process.exit(0);
    }

    const input = args[0];
    const outIdx = args.indexOf('-o');
    let outputPath = (outIdx !== -1 && args[outIdx + 1]) ? args[outIdx + 1] : null;

    let encryptedBuffer;

    if (input.startsWith('http://') || input.startsWith('https://') || !fs.existsSync(input)) {
        console.log(`[1/3] Resolving Meshy share link: ${input}...`);
        const meta = await extractMeshyMetadata(input);
        console.log(`      Title: ${meta.title}`);
        console.log(`      Task ID: ${meta.taskId || 'N/A'}`);
        console.log(`      Found encrypted payload: ${meta.modelUrl}`);

        if (!outputPath) {
            outputPath = sanitizeGlbFilename(meta.title).toLowerCase();
        }

        console.log('[2/3] Downloading encrypted .meshy container...');
        encryptedBuffer = await downloadEncryptedModel(meta.modelUrl);
    } else {
        console.log(`[1/3] Reading local encrypted file: ${input}...`);
        encryptedBuffer = fs.readFileSync(input);
        if (!outputPath) {
            outputPath = sanitizeGlbFilename(path.parse(input).name);
        }
    }

    console.log(`[3/3] Decrypting ${encryptedBuffer.length} bytes via WebAssembly engine...`);
    const startTime = Date.now();
    const glbBuffer = await decryptMeshyBuffer(encryptedBuffer);
    const duration = ((Date.now() - startTime) / 1000).toFixed(2);

    console.log(`      Decryption finished in ${duration}s`);
    console.log(`      Saving .glb (${(glbBuffer.length / 1024 / 1024).toFixed(2)} MB) to: ${outputPath}`);
    fs.writeFileSync(outputPath, glbBuffer);
    console.log(`Done! Saved to ${outputPath}`);
}

main().catch((err) => {
    console.error('Extraction Error:', err.message);
    process.exit(1);
});

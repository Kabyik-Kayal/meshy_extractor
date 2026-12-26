import fs from 'fs';
import { parentPort, workerData } from 'worker_threads';
import { decryptMeshyBuffer } from './decrypter.mjs';
import { downloadEncryptedModel } from './extractor.mjs';

/**
 * Isolated worker entrypoint that downloads (if needed), decrypts,
 * and writes the output .glb directly to disk so WebAssembly memory
 * is reclaimed immediately upon worker termination.
 */
async function run() {
    const { modelUrl, encryptedBuffer, outputPath } = workerData;

    let inputBuffer = encryptedBuffer;
    if (!inputBuffer && modelUrl) {
        inputBuffer = await downloadEncryptedModel(modelUrl);
    }

    if (!inputBuffer) {
        throw new Error('No encrypted model source supplied to worker.');
    }

    const startTime = Date.now();
    const glbBuffer = await decryptMeshyBuffer(inputBuffer);
    inputBuffer = null;

    const decryptionTimeSec = ((Date.now() - startTime) / 1000).toFixed(2);
    fs.writeFileSync(outputPath, glbBuffer);

    parentPort.postMessage({
        sizeBytes: glbBuffer.length,
        decryptionTimeSec
    });
}

run().catch((err) => {
    try {
        if (workerData?.outputPath && fs.existsSync(workerData.outputPath)) {
            fs.unlinkSync(workerData.outputPath);
        }
    } catch {
        // Ignore cleanup failure
    }
    throw err;
});

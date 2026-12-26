import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { Worker } from 'worker_threads';
import { MESHY_HOSTNAME, computeSignature } from '../public/shared/signature.js';

export { computeSignature };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const VENDOR_DIR = path.resolve(__dirname, '..', 'public', 'vendor');

let decryptionQueue = Promise.resolve();

/**
 * Initializes and returns the WASM loader instance.
 */
async function getWasmInstance() {
    const wasmPath = path.join(VENDOR_DIR, 'mesh_loader.wasm');
    const jsPath = path.join(VENDOR_DIR, 'mesh_loader.js');

    if (!fs.existsSync(wasmPath) || !fs.existsSync(jsPath)) {
        throw new Error(`WASM loader engine not found in ${VENDOR_DIR}`);
    }

    const fileUrl = pathToFileURL(jsPath).href;
    const loaderModule = await import(fileUrl);
    const initLoader = loaderModule.default || loaderModule;
    const wasmBinary = fs.readFileSync(wasmPath);

    const instance = await initLoader({
        wasmBinary,
        locateFile: (file) => file.endsWith('.wasm') ? wasmPath : file
    });

    return instance;
}

/**
 * Decrypts a binary .meshy encrypted container buffer into a standard glTF 2.0 (.glb) buffer.
 *
 * @param {Buffer|Uint8Array|ArrayBuffer} encryptedBuffer 
 * @returns {Promise<Buffer>} Decrypted standard glTF 2.0 (.glb) binary buffer
 */
export async function decryptMeshyBuffer(encryptedBuffer) {
    const instance = await getWasmInstance();

    const timestamp = Date.now();
    const signature = computeSignature(MESHY_HOSTNAME, timestamp);

    const authorized = instance.authorize(MESHY_HOSTNAME, timestamp, signature);
    if (!authorized) {
        throw new Error("Failed to authorize WASM decrypter module with computed signature.");
    }

    const uint8Input = encryptedBuffer instanceof Uint8Array
        ? new Uint8Array(encryptedBuffer.buffer, encryptedBuffer.byteOffset, encryptedBuffer.byteLength)
        : new Uint8Array(encryptedBuffer);

    const result = instance.processMeshyFile(uint8Input);

    if (!result || !result.success) {
        throw new Error(result?.error || "Decryption failed inside WebAssembly processMeshyFile engine.");
    }

    const outData = result.data;
    return Buffer.from(outData.buffer, outData.byteOffset, outData.byteLength);
}

/**
 * Runs model download/decryption inside an isolated Worker thread serialized by a queue
 * and writes the result directly to disk, reclaiming all WASM linear memory on exit.
 *
 * @param {{ modelUrl?: string, encryptedBuffer?: Buffer|Uint8Array, outputPath: string }} options
 * @returns {Promise<{ sizeBytes: number, decryptionTimeSec: string }>}
 */
export function decryptInWorker({ modelUrl, encryptedBuffer, outputPath }) {
    const task = decryptionQueue.then(() => new Promise((resolve, reject) => {
        const workerPath = path.join(__dirname, 'decrypt-worker.mjs');
        const workerData = { modelUrl, outputPath };
        const transferList = [];

        if (encryptedBuffer) {
            const view = encryptedBuffer instanceof Uint8Array
                ? encryptedBuffer
                : new Uint8Array(encryptedBuffer);
            const isStandaloneBuffer = view.byteOffset === 0 && view.byteLength === view.buffer.byteLength;
            const transferable = isStandaloneBuffer
                ? view.buffer
                : view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
            workerData.encryptedBuffer = new Uint8Array(transferable);
            transferList.push(transferable);
        }

        const worker = new Worker(workerPath, { workerData, transferList });
        let settled = false;

        const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            worker.terminate().catch(() => {}).finally(() => fn(value));
        };

        worker.once('message', (msg) => finish(resolve, msg));
        worker.once('error', (err) => finish(reject, err));
        worker.once('exit', (code) => {
            if (!settled) {
                settled = true;
                reject(new Error(`Decryption worker exited unexpectedly (code ${code}).`));
            }
        });
    }));

    // Keep queue advancing even if one task rejects
    decryptionQueue = task.catch(() => {});
    return task;
}

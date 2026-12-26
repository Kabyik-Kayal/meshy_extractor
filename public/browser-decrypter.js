import { MESHY_HOSTNAME, computeSignature } from '/shared/signature.js';

export { computeSignature };

/**
 * Decrypts a `.meshy` binary buffer directly inside the browser using WebAssembly.
 * Copies the output out of the WASM heap so linear memory can be garbage-collected.
 *
 * @param {ArrayBuffer|Uint8Array} encryptedBuffer
 * @returns {Promise<{ blob: Blob, byteLength: number, durationSec: number }>}
 */
export async function decryptMeshyInBrowser(encryptedBuffer) {
  const startTime = performance.now();
  const loaderModule = await import('/vendor/mesh_loader.js');
  const initLoader = loaderModule.default || loaderModule;

  const instance = await initLoader({
    locateFile: (file) => (file.endsWith('.wasm') ? '/vendor/mesh_loader.wasm' : file)
  });

  const timestamp = Date.now();
  const signature = computeSignature(MESHY_HOSTNAME, timestamp);

  if (!instance.authorize(MESHY_HOSTNAME, timestamp, signature)) {
    throw new Error('Failed to authorize WebAssembly decrypter module.');
  }

  const uint8Input = encryptedBuffer instanceof Uint8Array
    ? new Uint8Array(encryptedBuffer.buffer, encryptedBuffer.byteOffset, encryptedBuffer.byteLength)
    : new Uint8Array(encryptedBuffer);

  const result = instance.processMeshyFile(uint8Input);
  if (!result || !result.success || !result.data) {
    throw new Error(result?.error || 'Decryption failed inside WebAssembly engine.');
  }

  // Copy decrypted bytes out of WASM linear memory so the instance can be GC'd cleanly.
  const outCopy = new Uint8Array(result.data);
  const blob = new Blob([outCopy], { type: 'model/gltf-binary' });
  const durationSec = Number(((performance.now() - startTime) / 1000).toFixed(2));

  return {
    blob,
    byteLength: outCopy.byteLength,
    durationSec
  };
}

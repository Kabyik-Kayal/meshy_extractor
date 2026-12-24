const HOSTNAME = 'www.meshy.ai';

/**
 * Generates the signature required by the Meshy WebAssembly loader.
 *
 * @param {string} hostname
 * @param {number} timestamp
 * @returns {string}
 */
export function computeSignature(hostname, timestamp) {
  let r = BigInt('14695981039346656037');
  const n = BigInt('1099511628211');
  const a = BigInt('0xFFFFFFFFFFFFFFFF');
  const key = 'Meshy_Crypto_Key';
  const msg = `${hostname}:${timestamp}`;

  for (let i = 0; i < key.length; i++) {
    r ^= BigInt(key.charCodeAt(i));
    r = (r * n) & a;
  }

  for (let i = 0; i < msg.length; i++) {
    r ^= BigInt(msg.charCodeAt(i));
    r = (r * n) & a;
  }

  r ^= r >> BigInt(33);
  r = (r * BigInt('0xff51afd7ed558ccd')) & a;
  r ^= r >> BigInt(33);
  r = (r * BigInt('0xc4ceb9fe1a85ec53')) & a;
  r ^= r >> BigInt(33);

  return r.toString(16).padStart(16, '0');
}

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
  const signature = computeSignature(HOSTNAME, timestamp);

  if (!instance.authorize(HOSTNAME, timestamp, signature)) {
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

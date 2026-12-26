export const MESHY_HOSTNAME = 'www.meshy.ai';

/**
 * Generates the signature required by the Meshy WebAssembly loader.
 * Works identically in Node.js and browsers.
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
 * Converts a model title or filename into a safe `.glb` filename.
 *
 * @param {string} rawTitle
 * @returns {string}
 */
export function sanitizeGlbFilename(rawTitle) {
  const cleaned = String(rawTitle || '')
    .replace(/\.meshy$/i, '')
    .replace(/\.glb$/i, '')
    .replace(/[^a-zA-Z0-9_\-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'meshy-model';
  return `${cleaned}.glb`;
}

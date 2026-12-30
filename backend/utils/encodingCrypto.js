const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const VERSION = 'v1';

function getKey() {
  const hex = process.env.ENCODING_ENCRYPTION_KEY || '';
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('ENCODING_ENCRYPTION_KEY must be 64 hex characters (32 bytes). Run "node scripts/setup-env.js" in backend/.');
  }
  return Buffer.from(hex, 'hex');
}

/**
 * Encrypts a JSON-serializable value with AES-256-GCM.
 * Stored format: v1:<iv base64>:<auth tag base64>:<ciphertext base64>
 */
function encryptJson(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, getKey(), iv);
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join(':');
}

/** Decrypts a value produced by encryptJson. Throws if the key is wrong or data was modified. */
function decryptJson(payload) {
  if (typeof payload !== 'string') throw new Error('Encrypted encoding payload is invalid');
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error('Unsupported encoding payload format');

  const [, ivB64, tagB64, ciphertextB64] = parts;
  const decipher = crypto.createDecipheriv(ALGORITHM, getKey(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ciphertextB64, 'base64')),
    decipher.final(),
  ]);
  return JSON.parse(plaintext.toString('utf8'));
}

module.exports = { encryptJson, decryptJson };

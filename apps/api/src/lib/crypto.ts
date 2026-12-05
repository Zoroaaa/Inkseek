import { base64Decode, base64Encode } from './ids';

async function importKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** 存储源密钥落库前加密；CREDENTIALS_KEY 只存在于 Worker Secret。 */
export async function encryptSecret(plain: string, secret: string): Promise<string> {
  const key = await importKey(secret);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    new TextEncoder().encode(plain)
  );
  const combined = new Uint8Array(iv.length + cipher.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(cipher), iv.length);
  return base64Encode(combined);
}

export async function decryptSecret(payload: string, secret: string): Promise<string> {
  const key = await importKey(secret);
  const combined = base64Decode(payload);
  const iv = combined.slice(0, 12);
  const cipher = combined.slice(12);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, cipher);
  return new TextDecoder().decode(plain);
}

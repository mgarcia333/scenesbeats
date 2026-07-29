/**
 * Signs and verifies the "app_session" cookie that identifies the logged-in
 * user. Same design as the old Node/Laravel version (userId.expiresAt.hmac),
 * reimplemented with Web Crypto (crypto.subtle) since that's what's
 * available in the Workers runtime — no external crypto library needed.
 */
const TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signSession(userId, secret) {
  const expiresAt = Date.now() + TTL_MS;
  const payload = `${userId}.${expiresAt}`;
  const key = await hmacKey(secret);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return `${payload}.${toHex(signature)}`;
}

export async function verifySession(token, secret) {
  if (!token) return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [userId, expiresAt, signature] = parts;
  if (!/^\d+$/.test(userId) || !/^\d+$/.test(expiresAt)) return null;
  if (Number(expiresAt) < Date.now()) return null;

  const key = await hmacKey(secret);
  const expected = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${userId}.${expiresAt}`));
  if (!timingSafeEqual(toHex(expected), signature)) return null;

  return Number(userId);
}

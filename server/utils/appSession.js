import crypto from 'crypto';

const COOKIE_NAME = 'app_session';
const TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Signs an "app_session" token identifying `userId` (the Laravel user id) so
 * Laravel can trust the caller's identity without the client being able to
 * forge or read it. Format: "<userId>.<expiresAtMs>.<hmacHex>".
 * Laravel verifies this with the same APP_SESSION_SECRET.
 */
function signAppSession(userId) {
  const secret = process.env.APP_SESSION_SECRET;
  if (!secret) {
    throw new Error('APP_SESSION_SECRET is not set');
  }

  const expiresAt = Date.now() + TTL_MS;
  const payload = `${userId}.${expiresAt}`;
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('hex');

  return `${payload}.${signature}`;
}

function setAppSessionCookie(res, userId) {
  res.cookie(COOKIE_NAME, signAppSession(userId), {
    httpOnly: true,
    maxAge: TTL_MS,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  });
}

function clearAppSessionCookie(res) {
  res.clearCookie(COOKIE_NAME);
}

export { COOKIE_NAME, signAppSession, setAppSessionCookie, clearAppSessionCookie };

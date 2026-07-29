import { parseCookies, serializeCookie } from './cookies.js';
import { refreshSpotifyAccessToken } from './spotifyAuth.js';

/**
 * Resolves a usable Spotify access token for this request, transparently
 * refreshing it (and queuing updated Set-Cookie headers on `responseHeaders`)
 * if the access token is missing but a refresh token is available. Mirrors
 * the old requireSpotifyToken/injectSpotifyToken middleware.
 *
 * Returns null if no usable token could be resolved — callers decide
 * whether that's a hard 401 (required) or a soft degrade (optional).
 */
export async function resolveSpotifyToken(request, env, responseHeaders) {
  const cookies = parseCookies(request);
  let accessToken = cookies['spotify_access_token'];
  const refreshToken = cookies['spotify_refresh_token'];

  if (!accessToken && refreshToken) {
    try {
      const tokens = await refreshSpotifyAccessToken(env, refreshToken);
      accessToken = tokens.access_token;

      responseHeaders.append(
        'Set-Cookie',
        serializeCookie('spotify_access_token', accessToken, { maxAge: Math.min(tokens.expires_in, 3600) })
      );
      if (tokens.refresh_token) {
        responseHeaders.append(
          'Set-Cookie',
          serializeCookie('spotify_refresh_token', tokens.refresh_token, { maxAge: 30 * 24 * 60 * 60 })
        );
      }
    } catch {
      return null;
    }
  }

  return accessToken || null;
}

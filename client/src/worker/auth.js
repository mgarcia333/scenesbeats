import { parseCookies, serializeCookie, clearCookie } from './cookies.js';
import { signSession, verifySession } from './session.js';
import { hashPassword, verifyPassword } from './password.js';
import { json, errorResponse } from './http.js';
import {
  findUserById,
  findUserBySpotifyId,
  findUserByGoogleId,
  findUserByEmail,
  createUser,
  updateUser,
  touchLastSeen,
  sanitizeUser,
} from './db/users.js';
import {
  generateCodeVerifier,
  generateCodeChallenge,
  buildSpotifyAuthUrl,
  exchangeSpotifyCode,
  fetchSpotifyProfile,
} from './spotifyAuth.js';

const SPOTIFY_ACCESS_COOKIE_MAX_AGE = 3600; // Spotify access tokens are always 1h
const SPOTIFY_REFRESH_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;
const PKCE_VERIFIER_MAX_AGE = 10 * 60; // just needs to survive the redirect round-trip

/**
 * Resolves the logged-in user from the "app_session" cookie. Returns null
 * if missing/invalid/expired — callers decide whether that's a hard 401.
 * Direct equivalent of the old ResolveAppUser Laravel middleware.
 */
export async function requireUser(request, env) {
  const cookies = parseCookies(request);
  const token = cookies['app_session'];
  const userId = token ? await verifySession(token, env.WORKER_SESSION_SECRET) : null;
  if (!userId) return null;

  const user = await findUserById(env, userId);
  if (!user) return null;

  touchLastSeen(env, userId).catch(() => {});
  return user;
}

async function setAppSessionCookie(headers, userId, env) {
  const token = await signSession(userId, env.WORKER_SESSION_SECRET);
  headers.append('Set-Cookie', serializeCookie('app_session', token, { maxAge: 30 * 24 * 60 * 60 }));
}

function redirectTo(path, headers) {
  headers.set('Location', path);
  return new Response(null, { status: 302, headers });
}

/**
 * Finds-or-creates a user from a Spotify profile, linking to an existing
 * account by email if one exists (same rules as the old syncSpotifyUser).
 */
async function upsertSpotifyUser(env, profile) {
  let user = await findUserBySpotifyId(env, profile.id);

  if (!user) {
    user = await findUserByEmail(env, profile.email);
    if (user) {
      user = await updateUser(env, user.id, {
        spotify_id: profile.id,
        avatar: user.avatar || profile.images?.[0]?.url || null,
        name: profile.display_name,
      });
    } else {
      user = await createUser(env, {
        name: profile.display_name,
        email: profile.email,
        spotify_id: profile.id,
        avatar: profile.images?.[0]?.url || null,
      });
    }
  } else {
    user = await updateUser(env, user.id, {
      avatar: profile.images?.[0]?.url || null,
      name: profile.display_name,
    });
  }

  return user;
}

export function registerAuthRoutes(router) {
  // GET /api/auth/spotify — start the login flow (state='login')
  router.get('/api/auth/spotify', (request, env) => startSpotifyAuth(request, env, 'login'));

  // GET /api/auth/spotify/connect — link Spotify to an already-logged-in account
  router.get('/api/auth/spotify/connect', (request, env) => startSpotifyAuth(request, env, 'connect'));

  router.get('/api/auth/spotify/callback', async (request, env) => {
    const url = new URL(request.url);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state') || 'login';
    const headers = new Headers();
    headers.append('Set-Cookie', clearCookie('pkce_verifier'));

    if (!code) {
      return redirectTo('/?error=no_code_provided', headers);
    }

    try {
      const cookies = parseCookies(request);
      const codeVerifier = cookies['pkce_verifier'];
      if (!codeVerifier) {
        return redirectTo('/?error=missing_pkce_verifier', headers);
      }

      const tokens = await exchangeSpotifyCode(env, {
        code,
        redirectUri: `${url.origin}/api/auth/spotify/callback`,
        codeVerifier,
      });

      const profile = await fetchSpotifyProfile(tokens.access_token);
      const user = await upsertSpotifyUser(env, profile);

      headers.append(
        'Set-Cookie',
        serializeCookie('spotify_access_token', tokens.access_token, {
          maxAge: Math.min(tokens.expires_in, SPOTIFY_ACCESS_COOKIE_MAX_AGE),
        })
      );
      headers.append(
        'Set-Cookie',
        serializeCookie('spotify_refresh_token', tokens.refresh_token, { maxAge: SPOTIFY_REFRESH_COOKIE_MAX_AGE })
      );
      await setAppSessionCookie(headers, user.id, env);

      const redirectPath = state === 'connect' ? '/profile?spotify=connected' : '/';
      return redirectTo(redirectPath, headers);
    } catch (err) {
      console.error('Spotify auth callback error:', err.message);
      const redirectPath = state === 'connect' ? '/profile?error=spotify_auth_failed' : '/?error=spotify_auth_failed';
      return redirectTo(redirectPath, headers);
    }
  });

  router.get('/api/auth/me', async (request, env) => {
    const cookies = parseCookies(request);
    const accessToken = cookies['spotify_access_token'];
    if (!accessToken) {
      return json({ authenticated: false }, { status: 401 });
    }

    try {
      const profile = await fetchSpotifyProfile(accessToken);
      const user = await upsertSpotifyUser(env, profile);
      const headers = new Headers();
      await setAppSessionCookie(headers, user.id, env);

      return json(
        {
          authenticated: true,
          user: {
            id: user.id,
            spotify_id: profile.id,
            name: profile.display_name,
            email: profile.email,
            avatar: profile.images?.[0]?.url || null,
            image: profile.images?.[0]?.url || null,
            letterboxd_username: user.letterboxd_username || null,
          },
        },
        { headers }
      );
    } catch (err) {
      console.error('Error fetching profile:', err.message);
      return json({ authenticated: false }, { status: 401 });
    }
  });

  router.get('/api/auth/spotify/status', (request) => {
    const cookies = parseCookies(request);
    return json({ connected: !!cookies['spotify_access_token'] });
  });

  router.post('/api/auth/logout', () => {
    const headers = new Headers();
    headers.append('Set-Cookie', clearCookie('spotify_access_token'));
    headers.append('Set-Cookie', clearCookie('spotify_refresh_token'));
    headers.append('Set-Cookie', clearCookie('app_session'));
    return json({ message: 'Logged out successfully' }, { headers });
  });

  router.post('/api/auth/register', async (request, env) => {
    const body = await request.json();
    const { name, email, password } = body || {};
    if (!name || !email || !password || password.length < 8) {
      return errorResponse('name, email and a password (min 8 chars) are required', 422);
    }

    if (await findUserByEmail(env, email)) {
      return errorResponse('email already registered', 422);
    }

    const user = await createUser(env, { name, email, password: await hashPassword(password) });
    const headers = new Headers();
    await setAppSessionCookie(headers, user.id, env);

    return json(
      { status: 'success', user: sanitizeUser(user), message: 'User registered successfully' },
      { status: 201, headers }
    );
  });

  router.post('/api/auth/login', async (request, env) => {
    const body = await request.json();
    const { email, password } = body || {};
    if (!email || !password) {
      return errorResponse('email and password are required', 422);
    }

    const user = await findUserByEmail(env, email);
    if (!user || !user.password || !(await verifyPassword(password, user.password))) {
      return errorResponse('Invalid credentials', 401);
    }

    const headers = new Headers();
    await setAppSessionCookie(headers, user.id, env);
    return json({ status: 'success', user: sanitizeUser(user) }, { headers });
  });

  router.post('/api/auth/sync-google', async (request, env) => {
    const body = await request.json();
    const { google_id, name, email, avatar } = body || {};
    if (!google_id || !name || !email) {
      return errorResponse('google_id, name and email are required', 422);
    }

    let user = await findUserByGoogleId(env, google_id);
    if (!user) {
      user = await findUserByEmail(env, email);
      user = user
        ? await updateUser(env, user.id, { google_id, avatar: user.avatar || avatar || null })
        : await createUser(env, { name, email, google_id, avatar: avatar || null });
    }

    const headers = new Headers();
    await setAppSessionCookie(headers, user.id, env);
    return json({ status: 'success', user: sanitizeUser(user) }, { headers });
  });

  router.post('/api/auth/sync-letterboxd', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const { username } = (await request.json()) || {};
    if (!username) return errorResponse('username is required', 422);

    const updated = await updateUser(env, user.id, { letterboxd_username: username });
    return json({ status: 'success', user: sanitizeUser(updated) });
  });
}

async function startSpotifyAuth(request, env, state) {
  const url = new URL(request.url);
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = await generateCodeChallenge(codeVerifier);

  const headers = new Headers();
  headers.append('Set-Cookie', serializeCookie('pkce_verifier', codeVerifier, { maxAge: PKCE_VERIFIER_MAX_AGE }));
  headers.set(
    'Location',
    buildSpotifyAuthUrl(env, { redirectUri: `${url.origin}/api/auth/spotify/callback`, state, codeChallenge })
  );

  return new Response(null, { status: 302, headers });
}

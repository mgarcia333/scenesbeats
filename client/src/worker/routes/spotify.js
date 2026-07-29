import { json, errorResponse } from '../http.js';
import { resolveSpotifyToken } from '../spotifyToken.js';

async function spotifyGet(path, token) {
  const res = await fetch(`https://api.spotify.com/v1${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => null);
  return { data, status: res.status };
}

/**
 * Requires a Spotify access token (refreshing it transparently if needed).
 * Returns null and has already written the 401 response if missing —
 * matches the old requireSpotifyToken middleware.
 */
async function requireToken(request, env, headers) {
  const token = await resolveSpotifyToken(request, env, headers);
  return token;
}

export function registerSpotifyRoutes(router) {
  router.get('/api/spotify/top/:type', async (request, env) => {
    const headers = new Headers();
    const token = await requireToken(request, env, headers);
    if (!token) return errorResponse('No Spotify access token found', 401, headers);

    const url = new URL(request.url);
    const timeRange = url.searchParams.get('time_range') || 'medium_term';
    const limit = url.searchParams.get('limit') || 20;
    const { data, status } = await spotifyGet(
      `/me/top/${request.params.type}?time_range=${timeRange}&limit=${limit}`,
      token
    );
    return json(data, { status, headers });
  });

  router.get('/api/spotify/recently-played', async (request, env) => {
    const headers = new Headers();
    const token = await requireToken(request, env, headers);
    if (!token) return errorResponse('No Spotify access token found', 401, headers);

    const url = new URL(request.url);
    const limit = url.searchParams.get('limit') || 20;
    const before = url.searchParams.get('before');
    const { data, status } = await spotifyGet(
      `/me/player/recently-played?limit=${limit}${before ? `&before=${before}` : ''}`,
      token
    );
    return json(data, { status, headers });
  });

  router.get('/api/spotify/audio-features', async (request, env) => {
    const headers = new Headers();
    const token = await requireToken(request, env, headers);
    if (!token) return errorResponse('No Spotify access token found', 401, headers);

    const ids = new URL(request.url).searchParams.get('ids');
    if (!ids) return errorResponse('Missing track IDs param', 400, headers);

    const { data, status } = await spotifyGet(`/audio-features?ids=${ids}`, token);
    return json(data, { status, headers });
  });

  router.get('/api/spotify/recommendations', async (request, env) => {
    const headers = new Headers();
    const token = await requireToken(request, env, headers);
    if (!token) return errorResponse('No Spotify access token found', 401, headers);

    const search = new URL(request.url).search;
    const { data, status } = await spotifyGet(`/recommendations${search}`, token);
    return json(data, { status, headers });
  });

  router.get('/api/spotify/search', async (request, env) => {
    const headers = new Headers();
    const token = await requireToken(request, env, headers);
    if (!token) return errorResponse('No Spotify access token found', 401, headers);

    const url = new URL(request.url);
    const query = url.searchParams.get('query');
    const type = url.searchParams.get('type') || 'track';
    if (!query) return errorResponse('Query is required', 400, headers);

    const { data, status } = await spotifyGet(
      `/search?q=${encodeURIComponent(query)}&type=${type}&limit=20`,
      token
    );
    return json(data, { status, headers });
  });

  router.get('/api/spotify/search-artists', async (request, env) => {
    const headers = new Headers();
    const token = await requireToken(request, env, headers);
    if (!token) return errorResponse('No Spotify access token found', 401, headers);

    const query = new URL(request.url).searchParams.get('query');
    if (!query) return errorResponse('Query is required', 400, headers);

    const { data, status } = await spotifyGet(`/search?q=${encodeURIComponent(query)}&type=artist&limit=10`, token);
    if (status !== 200) return json(data, { status, headers });

    const artists = (data.artists?.items || []).map((artist) => ({
      id: artist.id,
      name: artist.name,
      genres: artist.genres?.slice(0, 3).join(', '),
      image: artist.images?.[0]?.url || null,
      followers: artist.followers?.total,
      external_url: artist.external_urls.spotify,
    }));
    return json(artists, { headers });
  });

  router.get('/api/spotify/search-tracks', async (request, env) => {
    const headers = new Headers();
    const token = await requireToken(request, env, headers);
    if (!token) return errorResponse('No Spotify access token found', 401, headers);

    const query = new URL(request.url).searchParams.get('query');
    if (!query) return errorResponse('Query is required', 400, headers);

    const { data, status } = await spotifyGet(`/search?q=${encodeURIComponent(query)}&type=track&limit=10`, token);
    if (status !== 200) return json(data, { status, headers });

    const tracks = (data.tracks?.items || []).map((track) => ({
      id: track.id,
      name: track.name,
      artist: track.artists?.[0]?.name,
      image: track.album?.images?.[0]?.url || null,
      external_url: track.external_urls.spotify,
    }));
    return json(tracks, { headers });
  });

  router.get('/api/spotify/search-albums', async (request, env) => {
    const headers = new Headers();
    const token = await requireToken(request, env, headers);
    if (!token) return errorResponse('No Spotify access token found', 401, headers);

    const query = new URL(request.url).searchParams.get('query');
    if (!query) return errorResponse('Query is required', 400, headers);

    const { data, status } = await spotifyGet(`/search?q=${encodeURIComponent(query)}&type=album&limit=10`, token);
    if (status !== 200) return json(data, { status, headers });

    const albums = (data.albums?.items || []).map((album) => ({
      id: album.id,
      name: album.name,
      artist: album.artists?.[0]?.name,
      image: album.images?.[0]?.url || null,
      external_url: album.external_urls.spotify,
    }));
    return json(albums, { headers });
  });

  router.get('/api/spotify/track/:id', async (request, env) => {
    const headers = new Headers();
    const token = await requireToken(request, env, headers);
    if (!token) return errorResponse('No Spotify access token found', 401, headers);

    // Patch for legacy corrupted IDs (e.g. 5cc7YU35GPW2gXWcWW3Zbk-0)
    const id = request.params.id.includes('-') ? request.params.id.split('-')[0] : request.params.id;
    const { data: track, status } = await spotifyGet(`/tracks/${id}`, token);
    if (status !== 200) return errorResponse('Failed to fetch track details', 500, headers);

    return json(
      {
        id: track.id,
        name: track.name,
        artist: track.artists[0].name,
        album: track.album.name,
        artwork: track.album.images[0]?.url,
        release_date: track.album.release_date,
        duration_ms: track.duration_ms,
        preview_url: track.preview_url,
        external_url: track.external_urls.spotify,
      },
      { headers }
    );
  });

  router.get('/api/spotify/currently-playing', async (request, env) => {
    const headers = new Headers();
    const token = await requireToken(request, env, headers);
    if (!token) return errorResponse('No Spotify access token found', 401, headers);

    const res = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (res.status === 204) return json({ is_playing: false }, { headers });

    const data = await res.json().catch(() => null);
    return json(data, { status: res.status, headers });
  });

  router.post('/api/spotify/playlist', async (request, env) => {
    const headers = new Headers();
    const token = await requireToken(request, env, headers);
    if (!token) return errorResponse('Spotify not connected', 401, headers);

    const { name, description = '', songs = [] } = (await request.json()) || {};
    if (!songs.length) return errorResponse('No songs provided', 400, headers);

    const me = await spotifyGet('/me', token);
    if (me.status !== 200) return errorResponse('Failed to create playlist', 500, headers);
    const userId = me.data.id;

    const playlistRes = await fetch(`https://api.spotify.com/v1/users/${userId}/playlists`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `ScenesBeats: ${name}`,
        description: description || 'Lista creada desde ScenesBeats',
        public: false,
      }),
    });
    if (!playlistRes.ok) return errorResponse('Failed to create playlist', 500, headers);
    const playlist = await playlistRes.json();

    const trackUris = [];
    for (const song of songs.slice(0, 50)) {
      try {
        const query = `${song.title} ${song.subtitle || ''}`.trim();
        const { data } = await spotifyGet(`/search?q=${encodeURIComponent(query)}&type=track&limit=1`, token);
        const track = data?.tracks?.items?.[0];
        if (track) trackUris.push(track.uri);
      } catch {
        // best-effort — skip songs we can't find, matching the old behaviour
      }
    }

    if (trackUris.length > 0) {
      await fetch(`https://api.spotify.com/v1/playlists/${playlist.id}/tracks`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ uris: trackUris }),
      });
    }

    return json(
      {
        success: true,
        playlist_url: playlist.external_urls.spotify,
        playlist_id: playlist.id,
        tracks_added: trackUris.length,
      },
      { headers }
    );
  });
}

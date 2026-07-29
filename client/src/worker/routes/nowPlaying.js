import { json, errorResponse } from '../http.js';
import { requireUser } from '../auth.js';

const STALE_AFTER_MS = 60 * 1000;

function toUtcMillis(sqliteTimestamp) {
  // D1's CURRENT_TIMESTAMP is "YYYY-MM-DD HH:MM:SS" (UTC, no timezone
  // marker) — Date needs an explicit "Z" and a "T" separator to parse it
  // reliably as UTC rather than local time.
  return new Date(`${sqliteTimestamp.replace(' ', 'T')}Z`).getTime();
}

export function registerNowPlayingRoutes(router) {
  // The browser already knows its own currently-playing track (it polls
  // Spotify directly for its own UI) — this just self-reports that status
  // so OTHER users can see it, replacing the old server-side broadcast.
  router.post('/api/spotify/now-playing/ping', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const { is_playing = false, track = null } = (await request.json()) || {};

    await env.DB.prepare(
      `INSERT INTO now_playing (user_id, track_id, track_name, artist, artwork, spotify_url, is_playing, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(user_id) DO UPDATE SET
         track_id = excluded.track_id,
         track_name = excluded.track_name,
         artist = excluded.artist,
         artwork = excluded.artwork,
         spotify_url = excluded.spotify_url,
         is_playing = excluded.is_playing,
         updated_at = CURRENT_TIMESTAMP`
    )
      .bind(
        user.id,
        track?.id || null,
        track?.name || null,
        track?.artist || null,
        track?.artwork || null,
        track?.spotify_url || null,
        is_playing ? 1 : 0
      )
      .run();

    return json({ ok: true });
  });

  router.get('/api/users/:id/now-playing', async (request, env) => {
    const row = await env.DB.prepare('SELECT * FROM now_playing WHERE user_id = ?').bind(request.params.id).first();
    if (!row || !row.is_playing) return json({ is_playing: false });

    if (Date.now() - toUtcMillis(row.updated_at) > STALE_AFTER_MS) {
      return json({ is_playing: false });
    }

    return json({
      is_playing: true,
      track: {
        id: row.track_id,
        name: row.track_name,
        artist: row.artist,
        artwork: row.artwork,
        spotify_url: row.spotify_url,
      },
    });
  });
}

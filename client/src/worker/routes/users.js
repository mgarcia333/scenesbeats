import { json, errorResponse } from '../http.js';
import { requireUser } from '../auth.js';
import { sanitizeUser } from '../db/users.js';
import { getFriends } from './friendships.js';

export function registerUserRoutes(router) {
  router.get('/api/users/search', async (request, env) => {
    const url = new URL(request.url);
    const query = url.searchParams.get('query') || '';

    const { results } = await env.DB.prepare('SELECT * FROM users WHERE name LIKE ? OR email LIKE ? LIMIT 10')
      .bind(`%${query}%`, `%${query}%`)
      .all();

    return json(results.map(sanitizeUser));
  });

  // Degrades gracefully to an empty list when not logged in, matching the
  // old behaviour (never suggest the current user to themselves).
  router.get('/api/users/suggestions', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return json([]);

    const { results } = await env.DB.prepare(
      `SELECT id, name, email, avatar FROM users
       WHERE id != ?
         AND id NOT IN (
           SELECT recipient_id FROM friendships WHERE sender_id = ?
           UNION
           SELECT sender_id FROM friendships WHERE recipient_id = ?
         )
       ORDER BY RANDOM()
       LIMIT 3`
    )
      .bind(user.id, user.id, user.id)
      .all();

    return json(results);
  });

  router.get('/api/users/:id', async (request, env) => {
    const target = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(request.params.id).first();
    if (!target) return errorResponse('Not Found', 404);

    const { results: lists } = await env.DB.prepare('SELECT * FROM media_lists WHERE user_id = ?')
      .bind(target.id)
      .all();
    const { results: favorites } = await env.DB.prepare(
      'SELECT * FROM favorites WHERE user_id = ? ORDER BY position'
    )
      .bind(target.id)
      .all();

    return json({ ...sanitizeUser(target), lists, favorites });
  });

  router.get('/api/users/:id/friends', async (request, env) => {
    const target = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(request.params.id).first();
    if (!target) return errorResponse('Not found', 404);

    return json(await getFriends(env, request.params.id));
  });
}

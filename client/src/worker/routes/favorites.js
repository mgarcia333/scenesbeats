import { json, errorResponse } from '../http.js';
import { requireUser } from '../auth.js';

export function registerFavoritesRoutes(router) {
  // Public: favorites are shown on public profiles too (GET /api/users/:id).
  router.get('/api/favorites', async (request, env) => {
    const url = new URL(request.url);
    const userId = url.searchParams.get('user_id');
    if (!userId) return errorResponse('user_id required', 400);

    const { results } = await env.DB.prepare('SELECT * FROM favorites WHERE user_id = ? ORDER BY created_at DESC')
      .bind(userId)
      .all();
    return json(results);
  });

  router.post('/api/favorites', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const body = (await request.json()) || {};
    const { type, position, external_id, title, subtitle = null, image_url = null } = body;
    if (!type || !position || !external_id || !title) {
      return errorResponse('type, position, external_id and title are required', 422);
    }
    if (position < 1 || position > 4) {
      return errorResponse('position must be between 1 and 4', 422);
    }

    const existing = await env.DB.prepare('SELECT id FROM favorites WHERE user_id = ? AND type = ? AND position = ?')
      .bind(user.id, type, position)
      .first();

    let favoriteId;
    if (existing) {
      await env.DB.prepare(
        'UPDATE favorites SET external_id = ?, title = ?, subtitle = ?, image_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
      )
        .bind(external_id, title, subtitle, image_url, existing.id)
        .run();
      favoriteId = existing.id;
    } else {
      const result = await env.DB.prepare(
        'INSERT INTO favorites (user_id, type, position, external_id, title, subtitle, image_url) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
        .bind(user.id, type, position, external_id, title, subtitle, image_url)
        .run();
      favoriteId = result.meta.last_row_id;
    }

    const favorite = await env.DB.prepare('SELECT * FROM favorites WHERE id = ?').bind(favoriteId).first();
    return json(favorite, { status: 201 });
  });

  router.delete('/api/favorites/:id', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const favorite = await env.DB.prepare('SELECT * FROM favorites WHERE id = ?').bind(request.params.id).first();
    if (!favorite) return errorResponse('Not found', 404);
    if (favorite.user_id !== user.id) return errorResponse('Forbidden', 403);

    await env.DB.prepare('DELETE FROM favorites WHERE id = ?').bind(request.params.id).run();
    return json({ message: 'Removed from favorites' });
  });
}

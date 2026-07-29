import { json, errorResponse } from '../http.js';
import { requireUser } from '../auth.js';

function parseActivity(row) {
  return { ...row, data: row.data ? JSON.parse(row.data) : null };
}

export function registerActivityRoutes(router) {
  // Public: community feed.
  router.get('/api/activities', async (request, env) => {
    const { results } = await env.DB.prepare(
      `SELECT a.id, a.user_id, a.type, a.subject_id, a.subject_type, a.data, a.created_at, a.updated_at,
              u.name as user_name, u.avatar as user_avatar
       FROM activities a
       JOIN users u ON u.id = a.user_id
       ORDER BY a.created_at DESC
       LIMIT 30`
    ).all();

    return json(
      results.map(({ user_name, user_avatar, ...row }) => ({
        ...parseActivity(row),
        user: { id: row.user_id, name: user_name, avatar: user_avatar },
      }))
    );
  });

  router.post('/api/activities', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const { type, data = null } = (await request.json()) || {};
    if (!type) return errorResponse('type is required', 422);

    const result = await env.DB.prepare('INSERT INTO activities (user_id, type, data) VALUES (?, ?, ?)')
      .bind(user.id, type, data ? JSON.stringify(data) : null)
      .run();

    const activity = await env.DB.prepare('SELECT * FROM activities WHERE id = ?').bind(result.meta.last_row_id).first();
    return json(parseActivity(activity), { status: 201 });
  });

  // Public: activity history shown on a user's profile.
  router.get('/api/users/:id/activities', async (request, env) => {
    const { results } = await env.DB.prepare(
      'SELECT * FROM activities WHERE user_id = ? ORDER BY created_at DESC LIMIT 20'
    )
      .bind(request.params.id)
      .all();

    return json(results.map(parseActivity));
  });
}

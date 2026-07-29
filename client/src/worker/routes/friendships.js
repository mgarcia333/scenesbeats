import { json, errorResponse } from '../http.js';
import { requireUser } from '../auth.js';
import { sanitizeUser } from '../db/users.js';

export async function getFriends(env, userId) {
  const { results } = await env.DB.prepare(
    `SELECT u.* FROM users u
     JOIN friendships f ON (
       (f.sender_id = ? AND f.recipient_id = u.id) OR
       (f.recipient_id = ? AND f.sender_id = u.id)
     )
     WHERE f.status = 'accepted'`
  )
    .bind(userId, userId)
    .all();
  return results.map(sanitizeUser);
}

export function registerFriendshipRoutes(router) {
  // Public: friend lists are shown on profiles.
  router.get('/api/friendships', async (request, env) => {
    const url = new URL(request.url);
    const userId = url.searchParams.get('user_id');
    if (!userId) return errorResponse('user_id required', 400);

    const user = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(userId).first();
    if (!user) return errorResponse('User not found', 404);

    return json(await getFriends(env, userId));
  });

  router.get('/api/friendships/pending', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const { results } = await env.DB.prepare(
      `SELECT f.id, f.sender_id, f.recipient_id, f.status, f.created_at, f.updated_at,
              u.name as sender_name, u.avatar as sender_avatar
       FROM friendships f
       JOIN users u ON u.id = f.sender_id
       WHERE f.recipient_id = ? AND f.status = 'pending'
       ORDER BY f.created_at DESC`
    )
      .bind(user.id)
      .all();

    return json(
      results.map((row) => ({
        id: row.id,
        sender_id: row.sender_id,
        recipient_id: row.recipient_id,
        status: row.status,
        created_at: row.created_at,
        updated_at: row.updated_at,
        sender: { id: row.sender_id, name: row.sender_name, avatar: row.sender_avatar },
      }))
    );
  });

  router.post('/api/friendships', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const { recipient_id } = (await request.json()) || {};
    if (!recipient_id) return errorResponse('recipient_id is required', 422);
    if (Number(recipient_id) === user.id) return errorResponse('recipient_id must be different from sender', 422);

    const recipient = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(recipient_id).first();
    if (!recipient) return errorResponse('recipient not found', 422);

    const existing = await env.DB.prepare(
      'SELECT * FROM friendships WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)'
    )
      .bind(user.id, recipient_id, recipient_id, user.id)
      .first();

    if (existing) {
      if (existing.status === 'rejected') {
        await env.DB.prepare('DELETE FROM friendships WHERE id = ?').bind(existing.id).run();
      } else {
        return errorResponse('Relación ya existe o pendiente', 400);
      }
    }

    const result = await env.DB.prepare("INSERT INTO friendships (sender_id, recipient_id, status) VALUES (?, ?, 'pending')")
      .bind(user.id, recipient_id)
      .run();

    const friendship = await env.DB.prepare('SELECT * FROM friendships WHERE id = ?')
      .bind(result.meta.last_row_id)
      .first();
    return json(friendship, { status: 201 });
  });

  router.put('/api/friendships/:id', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const { status } = (await request.json()) || {};
    if (!['accepted', 'rejected'].includes(status)) return errorResponse('status must be accepted or rejected', 422);

    const friendship = await env.DB.prepare('SELECT * FROM friendships WHERE id = ?').bind(request.params.id).first();
    if (!friendship) return errorResponse('Request not found', 404);
    if (friendship.recipient_id !== user.id) return errorResponse('Forbidden', 403);

    await env.DB.prepare('UPDATE friendships SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .bind(status, request.params.id)
      .run();

    if (status === 'accepted') {
      const sender = await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(friendship.sender_id).first();
      await env.DB.prepare(
        "INSERT INTO activities (user_id, type, subject_id, subject_type, data) VALUES (?, 'friend_added', ?, 'User', ?)"
      )
        .bind(friendship.recipient_id, friendship.sender_id, JSON.stringify({ friend_name: sender?.name }))
        .run();
    }

    return json(await env.DB.prepare('SELECT * FROM friendships WHERE id = ?').bind(request.params.id).first());
  });

  router.delete('/api/friendships/:id', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const friendship = await env.DB.prepare('SELECT * FROM friendships WHERE id = ?').bind(request.params.id).first();
    if (!friendship) return errorResponse('Not found', 404);
    if (friendship.sender_id !== user.id && friendship.recipient_id !== user.id) {
      return errorResponse('Forbidden', 403);
    }

    await env.DB.prepare('DELETE FROM friendships WHERE id = ?').bind(request.params.id).run();
    return json({ message: 'Eliminado con éxito' });
  });
}

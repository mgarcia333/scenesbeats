import { json, errorResponse } from '../http.js';
import { requireUser } from '../auth.js';

const VALID_TYPES = ['text', 'gif', 'movie', 'song', 'list', 'album', 'artist'];

function shapeMessage(row) {
  return {
    id: row.id,
    room_id: row.room_id,
    user_id: row.user_id,
    content: row.content,
    type: row.type,
    gif_url: row.gif_url,
    item_id: row.item_id,
    item_type: row.item_type,
    item_title: row.item_title,
    item_image: row.item_image,
    item_subtitle: row.item_subtitle,
    created_at: row.created_at,
    updated_at: row.updated_at,
    user: { id: row.user_id, name: row.user_name, avatar: row.user_avatar },
  };
}

export function registerChatRoutes(router) {
  // Public read (matches the old behaviour — no auth check on chat history).
  // The frontend polls this on an interval instead of a Socket.io push.
  router.get('/api/chat/:room_id', async (request, env) => {
    const { results } = await env.DB.prepare(
      `SELECT c.*, u.name as user_name, u.avatar as user_avatar
       FROM chat_messages c
       JOIN users u ON u.id = c.user_id
       WHERE c.room_id = ?
       ORDER BY c.created_at ASC
       LIMIT 100`
    )
      .bind(request.params.room_id)
      .all();

    return json(results.map(shapeMessage));
  });

  router.post('/api/chat/:room_id', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const body = (await request.json()) || {};
    const { content = null, type = 'text', gif_url = null, item_id = null, item_type = null, item_title = null, item_image = null, item_subtitle = null } = body;

    if (!VALID_TYPES.includes(type)) return errorResponse('invalid type', 422);

    const result = await env.DB.prepare(
      `INSERT INTO chat_messages
         (room_id, user_id, content, type, gif_url, item_id, item_type, item_title, item_image, item_subtitle)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(request.params.room_id, user.id, content, type, gif_url, item_id, item_type, item_title, item_image, item_subtitle)
      .run();

    const message = await env.DB.prepare(
      `SELECT c.*, u.name as user_name, u.avatar as user_avatar FROM chat_messages c JOIN users u ON u.id = c.user_id WHERE c.id = ?`
    )
      .bind(result.meta.last_row_id)
      .first();

    return json(shapeMessage(message), { status: 201 });
  });
}

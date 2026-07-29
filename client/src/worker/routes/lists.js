import { json, errorResponse } from '../http.js';
import { requireUser } from '../auth.js';
import { sanitizeUser } from '../db/users.js';

async function loadList(env, id) {
  const list = await env.DB.prepare('SELECT * FROM media_lists WHERE id = ?').bind(id).first();
  if (!list) return null;

  const { results: items } = await env.DB.prepare(
    'SELECT * FROM media_list_items WHERE media_list_id = ? ORDER BY created_at ASC'
  )
    .bind(id)
    .all();
  const { results: collaborators } = await env.DB.prepare(
    `SELECT u.* FROM media_list_collaborators c JOIN users u ON u.id = c.user_id WHERE c.media_list_id = ?`
  )
    .bind(id)
    .all();
  const owner = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(list.user_id).first();

  return {
    ...list,
    is_public: !!list.is_public,
    items,
    collaborators: collaborators.map(sanitizeUser),
    user: sanitizeUser(owner),
  };
}

async function canEdit(env, list, userId) {
  if (list.user_id === userId) return true;
  const row = await env.DB.prepare('SELECT 1 FROM media_list_collaborators WHERE media_list_id = ? AND user_id = ?')
    .bind(list.id, userId)
    .first();
  return !!row;
}

export function registerListRoutes(router) {
  router.get('/api/lists', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const { results: rows } = await env.DB.prepare(
      `SELECT DISTINCT ml.* FROM media_lists ml
       LEFT JOIN media_list_collaborators c ON c.media_list_id = ml.id
       WHERE ml.user_id = ? OR c.user_id = ?`
    )
      .bind(user.id, user.id)
      .all();

    const lists = await Promise.all(rows.map((row) => loadList(env, row.id)));
    return json(lists);
  });

  router.post('/api/lists', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const body = (await request.json()) || {};
    const { name, description = null, cover_image_url = null, is_public = true } = body;
    if (!name) return errorResponse('name is required', 422);

    const result = await env.DB.prepare(
      'INSERT INTO media_lists (user_id, name, description, cover_image_url, is_public) VALUES (?, ?, ?, ?, ?)'
    )
      .bind(user.id, name, description, cover_image_url, is_public ? 1 : 0)
      .run();

    const listId = result.meta.last_row_id;

    await env.DB.prepare('INSERT INTO activities (user_id, type, data) VALUES (?, ?, ?)')
      .bind(user.id, 'list_created', JSON.stringify({ list_id: listId, list_name: name }))
      .run();

    return json(await loadList(env, listId), { status: 201 });
  });

  router.get('/api/lists/:id', async (request, env) => {
    const list = await loadList(env, request.params.id);
    if (!list) return errorResponse('Not Found', 404);
    return json(list);
  });

  router.put('/api/lists/:id', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const list = await env.DB.prepare('SELECT * FROM media_lists WHERE id = ?').bind(request.params.id).first();
    if (!list) return errorResponse('Not Found', 404);
    if (list.user_id !== user.id) return errorResponse('Forbidden', 403);

    const body = (await request.json()) || {};
    const fields = {};
    for (const key of ['name', 'description', 'cover_image_url', 'is_public']) {
      if (key in body) fields[key] = key === 'is_public' ? (body[key] ? 1 : 0) : body[key];
    }

    const keys = Object.keys(fields);
    if (keys.length > 0) {
      const setClause = keys.map((k) => `${k} = ?`).join(', ');
      await env.DB.prepare(`UPDATE media_lists SET ${setClause}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
        .bind(...keys.map((k) => fields[k]), request.params.id)
        .run();
    }

    return json(await loadList(env, request.params.id));
  });

  router.delete('/api/lists/:id', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const list = await env.DB.prepare('SELECT * FROM media_lists WHERE id = ?').bind(request.params.id).first();
    if (!list) return errorResponse('Not Found', 404);
    if (list.user_id !== user.id) return errorResponse('Forbidden', 403);

    await env.DB.prepare('DELETE FROM media_lists WHERE id = ?').bind(request.params.id).run();
    return json({ message: 'Deleted successfully' });
  });

  router.post('/api/lists/:id/items', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const list = await env.DB.prepare('SELECT * FROM media_lists WHERE id = ?').bind(request.params.id).first();
    if (!list) return errorResponse('List Not Found', 404);
    if (!(await canEdit(env, list, user.id))) return errorResponse('Forbidden', 403);

    const body = (await request.json()) || {};
    const { type, external_id, title, subtitle = null, image_url = null } = body;
    if (!type || !external_id || !title) return errorResponse('type, external_id and title are required', 422);

    const exists = await env.DB.prepare(
      'SELECT id FROM media_list_items WHERE media_list_id = ? AND external_id = ? AND type = ?'
    )
      .bind(list.id, external_id, type)
      .first();
    if (exists) return errorResponse('Item already in list', 409);

    const result = await env.DB.prepare(
      'INSERT INTO media_list_items (media_list_id, type, external_id, title, subtitle, image_url) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(list.id, type, external_id, title, subtitle, image_url)
      .run();

    if (!list.cover_image_url && image_url) {
      await env.DB.prepare('UPDATE media_lists SET cover_image_url = ? WHERE id = ?').bind(image_url, list.id).run();
    }

    const item = await env.DB.prepare('SELECT * FROM media_list_items WHERE id = ?')
      .bind(result.meta.last_row_id)
      .first();
    return json(item, { status: 201 });
  });

  router.delete('/api/lists/:id/items/:itemId', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const list = await env.DB.prepare('SELECT * FROM media_lists WHERE id = ?').bind(request.params.id).first();
    if (!list || !(await canEdit(env, list, user.id))) return errorResponse('Forbidden', 403);

    const item = await env.DB.prepare('SELECT * FROM media_list_items WHERE media_list_id = ? AND id = ?')
      .bind(request.params.id, request.params.itemId)
      .first();
    if (!item) return errorResponse('Item Not Found', 404);

    await env.DB.prepare('DELETE FROM media_list_items WHERE id = ?').bind(request.params.itemId).run();
    return json({ message: 'Item removed from list' });
  });

  router.post('/api/lists/:id/collaborators', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const list = await env.DB.prepare('SELECT * FROM media_lists WHERE id = ?').bind(request.params.id).first();
    if (!list) return errorResponse('List Not Found', 404);
    if (list.user_id !== user.id) return errorResponse('Forbidden', 403);

    const { user_id } = (await request.json()) || {};
    if (!user_id) return errorResponse('user_id is required', 422);
    if (Number(user_id) === list.user_id) return errorResponse('Owner cannot be a collaborator', 400);

    const target = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(user_id).first();
    if (!target) return errorResponse('user not found', 422);

    await env.DB.prepare('INSERT OR IGNORE INTO media_list_collaborators (media_list_id, user_id) VALUES (?, ?)')
      .bind(list.id, user_id)
      .run();

    return json({ message: 'Collaborator added successfully' });
  });

  router.delete('/api/lists/:id/collaborators', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const list = await env.DB.prepare('SELECT * FROM media_lists WHERE id = ?').bind(request.params.id).first();
    if (!list) return errorResponse('List Not Found', 404);
    if (list.user_id !== user.id) return errorResponse('Forbidden', 403);

    const { user_id } = (await request.json()) || {};
    if (!user_id) return errorResponse('user_id is required', 422);

    await env.DB.prepare('DELETE FROM media_list_collaborators WHERE media_list_id = ? AND user_id = ?')
      .bind(list.id, user_id)
      .run();

    return json({ message: 'Collaborator removed successfully' });
  });
}

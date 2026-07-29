import { json, errorResponse } from '../http.js';
import { requireUser } from '../auth.js';

export async function saveRecommendationHistoryForUser(env, userId, recommendations) {
  let saved = 0;
  for (const rec of recommendations) {
    const type = rec.tipo || rec.type;
    const title = rec.titulo || rec.title;
    if (!type || !title) continue;

    await env.DB.prepare(
      `INSERT INTO recommendation_histories (user_id, type, title, subtitle, image_url, external_id, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        userId,
        type,
        title,
        rec.subtitulo || rec.subtitle || null,
        rec.image_url || null,
        rec.external_id || null,
        rec.motivo || rec.reason || null
      )
      .run();
    saved++;
  }
  return saved;
}

export function registerRecommendationHistoryRoutes(router) {
  router.get('/api/recommendations/history', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const { results } = await env.DB.prepare(
      'SELECT * FROM recommendation_histories WHERE user_id = ? ORDER BY created_at DESC LIMIT 30'
    )
      .bind(user.id)
      .all();

    return json(results);
  });

  router.post('/api/recommendations/history', async (request, env) => {
    const user = await requireUser(request, env);
    if (!user) return errorResponse('Unauthenticated.', 401);

    const { recommendations } = (await request.json()) || {};
    if (!Array.isArray(recommendations) || recommendations.length === 0) {
      return errorResponse('recommendations array is required', 422);
    }

    const saved = await saveRecommendationHistoryForUser(env, user.id, recommendations);
    return json({ message: 'Recommendations saved successfully', saved }, { status: 201 });
  });
}

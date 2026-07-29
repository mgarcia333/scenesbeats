import { Router } from 'itty-router';
import { registerAuthRoutes } from './src/worker/auth.js';
import { registerFavoritesRoutes } from './src/worker/routes/favorites.js';
import { registerListRoutes } from './src/worker/routes/lists.js';
import { registerFriendshipRoutes } from './src/worker/routes/friendships.js';
import { registerActivityRoutes } from './src/worker/routes/activities.js';
import { registerChatRoutes } from './src/worker/routes/chat.js';
import { registerRecommendationHistoryRoutes } from './src/worker/routes/recommendationHistory.js';
import { registerUserRoutes } from './src/worker/routes/users.js';
import { registerSpotifyRoutes } from './src/worker/routes/spotify.js';
import { registerMovieRoutes } from './src/worker/routes/movie.js';
import { registerNowPlayingRoutes } from './src/worker/routes/nowPlaying.js';
import { registerRecommendationRoutes } from './src/worker/routes/recommendations.js';

/**
 * Single Cloudflare Worker serving both the static React build (via the
 * ASSETS binding, see wrangler.toml) and the entire API (via D1) — no
 * separate backend server. See the migration plan for the full rationale.
 */
const router = Router();

registerAuthRoutes(router);
registerFavoritesRoutes(router);
registerListRoutes(router);
registerFriendshipRoutes(router);
registerActivityRoutes(router);
registerChatRoutes(router);
registerRecommendationHistoryRoutes(router);
registerUserRoutes(router);
registerSpotifyRoutes(router);
registerMovieRoutes(router);
registerNowPlayingRoutes(router);
registerRecommendationRoutes(router);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      const response = await router.fetch(request, env, ctx);
      return (
        response ||
        new Response(JSON.stringify({ error: 'Not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    }

    return env.ASSETS.fetch(request);
  },
};

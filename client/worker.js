/**
 * Cloudflare Worker acting as the single public entry point for ScenesBeats.
 *
 * Why this exists: without a custom domain, the frontend (this Worker, at
 * scenesbeats.mgarciap.workers.dev) and the backend (Node + Laravel on an
 * Oracle Cloud VM, reachable only by IP) can't share a root domain. Routing
 * everything through this Worker makes the browser see a single origin —
 * the static SPA and the API/WebSocket traffic all come from the same host
 * — so cookies (httpOnly, SameSite=Lax) keep working with zero CORS setup,
 * exactly like the original same-origin Nginx design.
 *
 * The Worker <-> Oracle hop travels over plain HTTP on the public internet
 * (no TLS on the origin) since only Cloudflare's edge talks to it, never the
 * browser directly. See DEPLOYMENT.md for the trade-offs and how to
 * restrict Oracle's firewall to Cloudflare's IP ranges to mitigate this.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    const isBackendPath =
      url.pathname.startsWith('/api/') ||
      url.pathname.startsWith('/socket.io/') ||
      url.pathname.startsWith('/laravel-api/');

    if (!isBackendPath) {
      // Static SPA assets (the Vite build). Unmatched paths fall back to
      // index.html via `not_found_handling` in wrangler.toml.
      return env.ASSETS.fetch(request);
    }

    if (!env.ORACLE_HOST) {
      return new Response('ORACLE_HOST is not configured (see wrangler.toml)', { status: 500 });
    }

    const target = new URL(request.url);
    target.protocol = 'http:';
    target.hostname = env.ORACLE_HOST;
    target.port = env.ORACLE_PORT || '80';

    const proxied = new Request(target.toString(), request);
    proxied.headers.set('Host', env.ORACLE_HOST);
    proxied.headers.set('X-Forwarded-Proto', 'https');
    proxied.headers.set('X-Forwarded-Host', url.hostname);

    return fetch(proxied);
  },
};

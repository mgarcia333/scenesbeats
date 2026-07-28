# Variables de entorno — guía unificada

ScenesBeats se despliega sin dominio propio:

- **Frontend + proxy** → un **Cloudflare Worker** en `https://scenesbeats.mgarciap.workers.dev` (`client/worker.js` + `client/wrangler.toml`). Sirve el build de React y reenvía `/api/`, `/socket.io/` y `/laravel-api/` al backend.
- **Backend** (Node + Laravel + MySQL, vía Docker Compose) → una VM de **Oracle Cloud**, sin dominio, solo con IP pública. Nunca la visita un navegador directamente — solo el Worker.

Al pasar todo por el Worker, el navegador ve **un único origen** (`scenesbeats.mgarciap.workers.dev`), así que no hace falta CORS de verdad ni trucos de cookies cross-site — es el mismo patrón "same-origin" del plan original, solo que el Worker hace de Nginx de borde en vez de un servidor propio.

Ficheros reales a crear (nunca se commitean, todos están en `.gitignore`):

| Fichero | A partir de | Usado por |
|---|---|---|
| `server/.env` | `server/.env.example` | Desarrollo local del servidor Node |
| `server/.env.production` | `server/.env.production.example` | `docker-compose.prod.yml` en Oracle Cloud (servicio `api-node`) |
| `laravel-api/.env` | `laravel-api/.env.example` | Desarrollo local de Laravel |
| `laravel-api/.env.production` | `laravel-api/.env.production.example` | `docker-compose.prod.yml` en Oracle Cloud (servicio `api-laravel`) |
| `.env` (raíz) | `.env.example` | `docker-compose.prod.yml` en Oracle Cloud (sustitución de `${FRONTEND_URL}`, etc.) |

El único fichero que SÍ hay que editar y sí se commitea es `client/wrangler.toml` (no lleva secretos, solo la IP pública de Oracle).

## 1. Credenciales que TÚ tienes que obtener

| Variable | Dónde se saca | Usada en |
|---|---|---|
| `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET` | [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) → crear una app | `server/.env.production` |
| `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey) | `server/.env.production` |
| `TMDB_API_KEY` | [TMDB → Settings → API](https://www.themoviedb.org/settings/api) | `server/.env.production` |
| `DB_PASSWORD` (y `DB_ROOT_PASSWORD`) | Inventada por ti, una contraseña fuerte | `.env` raíz (Oracle Cloud) |
| `APP_KEY` | Generada con `php artisan key:generate --show` | `laravel-api/.env.production` |
| `APP_SESSION_SECRET` | Generada con `openssl rand -hex 32` — **el mismo valor exacto** en los dos ficheros | `server/.env.production` y `laravel-api/.env.production` |
| IP pública de la VM de Oracle | La ves al crear la instancia en el panel de Oracle Cloud | `client/wrangler.toml` (`ORACLE_HOST`) |

**Importante sobre Spotify**: si la app sigue en "Development Mode" en el dashboard, solo funcionará para ~25 usuarios que añadas a mano a la allowlist. Para producción real hay que pedir "Extended Quota Mode" — puede tardar días, pídelo cuanto antes. El redirect URI a añadir es `https://scenesbeats.mgarciap.workers.dev/api/auth/spotify/callback`.

## 2. Un único origen público, un único valor a propagar

Todo gira en torno a **`FRONTEND_URL=https://scenesbeats.mgarciap.workers.dev`** (la URL del Worker). Se usa en tres sitios, siempre con el mismo valor:

| Dónde | Para qué |
|---|---|
| `.env` raíz (Oracle) | `docker-compose.prod.yml` lo reparte a `api-node` y `api-laravel` |
| `server/.env.production` | Redirecciones tras login, `FRONTEND_URL` de `cors()`/Socket.IO |
| `laravel-api/.env.production` | `APP_URL`, `FRONTEND_URL` (CORS, aunque al ser same-origin vía Worker es más una red de seguridad que un requisito estricto) |

Y **`client/wrangler.toml`** tiene la única variable que apunta hacia el otro lado (frontend → backend): `ORACLE_HOST`, la IP pública de la VM.

## 3. Valores que puedes dejar tal cual

Todo lo relacionado con la topología interna de Docker en Oracle Cloud (`DB_HOST=db`, `LARAVEL_API_URL=http://nginx/laravel-api/api`, `DB_CONNECTION=mysql`, etc.) ya viene fijado en `docker-compose.prod.yml`. Nginx en Oracle no necesita certificado ni configuración HTTPS — solo lo alcanza el Worker por HTTP simple.

## 4. Checklist antes de desplegar

- [ ] Instancia de Oracle Cloud creada, con IP pública anotada.
- [ ] Puerto 80 abierto en la Security List de la VCN **y** en el firewall del sistema (`iptables`) — ver `DEPLOYMENT.md`.
- [ ] `client/wrangler.toml` → `ORACLE_HOST` relleno con esa IP.
- [ ] App de Spotify creada, con el redirect URI `https://scenesbeats.mgarciap.workers.dev/api/auth/spotify/callback` añadido.
- [ ] Solicitud de Extended Quota Mode enviada a Spotify (si aplica).
- [ ] API key de TMDB y de Gemini obtenidas.
- [ ] Contraseña de MySQL decidida.
- [ ] `APP_KEY` de Laravel generada.
- [ ] `APP_SESSION_SECRET` generado y copiado igual en `server/.env.production` y `laravel-api/.env.production`.
- [ ] `.env`, `server/.env.production` y `laravel-api/.env.production` creados en la VM de Oracle (nunca en git).

Ver `DEPLOYMENT.md` para los pasos completos de despliegue.

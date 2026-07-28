# Variables de entorno — guía unificada

ScenesBeats se despliega en dos sitios distintos:

- **Frontend** (React/Vite) → **Cloudflare Pages**, sirviendo `scenesbeats.com`.
- **Backend** (Node + Laravel + MySQL, vía Docker Compose) → una VM de **Oracle Cloud**, sirviendo `api.scenesbeats.com`.

Al ser dominios distintos, el navegador trata las llamadas del frontend al backend como **cross-origin** (aunque same-site, porque comparten `scenesbeats.com` como dominio raíz). Por eso hace falta CORS de verdad en Node y Laravel, y por eso las cookies se configuran con cuidado — todo esto ya está implementado en el código, aquí solo tienes que rellenar las credenciales.

Ficheros reales a crear (nunca se commitean, todos están en `.gitignore`):

| Fichero | A partir de | Usado por |
|---|---|---|
| `client` → variables de build en el dashboard de Cloudflare Pages | — (no es un fichero local) | Build del frontend en Cloudflare Pages |
| `server/.env` | `server/.env.example` | Desarrollo local del servidor Node |
| `server/.env.production` | `server/.env.production.example` | `docker-compose.prod.yml` en el VPS/Oracle (servicio `api-node`) |
| `laravel-api/.env` | `laravel-api/.env.example` | Desarrollo local de Laravel |
| `laravel-api/.env.production` | `laravel-api/.env.production.example` | `docker-compose.prod.yml` en el VPS/Oracle (servicio `api-laravel`) |
| `.env` (raíz) | `.env.example` | `docker-compose.prod.yml` (sustitución de `${DOMAIN}`, `${FRONTEND_URL}`, etc.) |

## 1. Credenciales que TÚ tienes que obtener

| Variable | Dónde se saca | Usada en |
|---|---|---|
| `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET` | [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) → crear una app | `server/.env.production` |
| `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey) | `server/.env.production` |
| `TMDB_API_KEY` | [TMDB → Settings → API](https://www.themoviedb.org/settings/api) | `server/.env.production` |
| `DB_PASSWORD` (y `DB_ROOT_PASSWORD`) | Inventada por ti, una contraseña fuerte | `.env` raíz (Oracle Cloud) |
| `APP_KEY` | Generada con `php artisan key:generate --show` | `laravel-api/.env.production` |
| `APP_SESSION_SECRET` | Generada con `openssl rand -hex 32` — **el mismo valor exacto** en los dos ficheros | `server/.env.production` y `laravel-api/.env.production` |

**Importante sobre Spotify**: si la app sigue en "Development Mode" en el dashboard, solo funcionará para ~25 usuarios que añadas a mano a la allowlist. Para producción real hay que pedir "Extended Quota Mode" — puede tardar días, pídelo cuanto antes.

## 2. Dos dominios, dos configuraciones

### Frontend — `scenesbeats.com` (Cloudflare Pages)

Estas NO van en un fichero `.env` local — se configuran en el dashboard de Cloudflare Pages (Settings → Environment variables), porque Pages compila el proyecto en su propia infraestructura:

| Variable | Valor |
|---|---|
| `VITE_NODE_API_URL` | `https://api.scenesbeats.com` |
| `VITE_LARAVEL_API_URL` | `https://api.scenesbeats.com/laravel-api/api` |

### Backend — `api.scenesbeats.com` (Oracle Cloud)

| Variable | Valor de producción | Fichero |
|---|---|---|
| `DOMAIN` | `api.scenesbeats.com` | `.env` raíz |
| `FRONTEND_URL` | `https://scenesbeats.com` | `.env` raíz (se propaga a `server/.env.production` y `laravel-api/.env.production` vía `docker-compose.prod.yml`) |
| `SPOTIFY_REDIRECT_URI` | `https://api.scenesbeats.com/api/auth/spotify/callback` | Fijado por `docker-compose.prod.yml` a partir de `DOMAIN` — cópialo también en el dashboard de Spotify |
| `APP_URL` | `https://api.scenesbeats.com` | Fijado por `docker-compose.prod.yml` a partir de `DOMAIN` |

**Por qué funciona así**: al mantener el frontend en el dominio raíz (`scenesbeats.com`) y el backend en un subdominio (`api.scenesbeats.com`), ambos siguen siendo *same-site* aunque no *same-origin*. Eso significa que las cookies `httpOnly` (`spotify_access_token`, `app_session`) que pone el backend se siguen enviando en las llamadas del frontend sin necesitar trucos adicionales — solo hace falta `withCredentials: true` en el cliente (ya está en `client/src/api.js`) y una política CORS explícita con el origen exacto del frontend (ya está en `laravel-api/config/cors.php` y en la configuración de `cors()`/Socket.IO de `server/server.js`).

## 3. Valores que puedes dejar tal cual

Todo lo relacionado con la topología interna de Docker en Oracle Cloud (`DB_HOST=db`, `LARAVEL_API_URL=http://nginx/laravel-api/api`, `DB_CONNECTION=mysql`, etc.) ya viene fijado en `docker-compose.prod.yml`.

## 4. Checklist antes de desplegar

- [ ] App de Spotify creada, con el redirect URI `https://api.scenesbeats.com/api/auth/spotify/callback` añadido.
- [ ] Solicitud de Extended Quota Mode enviada a Spotify (si aplica).
- [ ] API key de TMDB obtenida.
- [ ] API key de Gemini obtenida.
- [ ] Contraseña de MySQL decidida.
- [ ] `APP_KEY` de Laravel generada.
- [ ] `APP_SESSION_SECRET` generado y copiado igual en `server/.env.production` y `laravel-api/.env.production`.
- [ ] `.env`, `server/.env.production` y `laravel-api/.env.production` creados en la VM de Oracle (nunca en git).
- [ ] Variables `VITE_NODE_API_URL` / `VITE_LARAVEL_API_URL` configuradas en Cloudflare Pages.

Ver `DEPLOYMENT.md` para los pasos completos de despliegue.

# Variables de entorno — guía unificada

ScenesBeats es ahora **un único Cloudflare Worker** (`client/`): sirve el frontend estático y toda la API, leyendo/escribiendo en **Cloudflare D1**. No hay servidor propio, ni Node, ni Laravel, ni MySQL — todo vive en la capa gratuita de Cloudflare.

## 1. Secretos del Worker (Settings → Variables and Secrets, marcados como "Secret")

| Variable | Dónde se saca | Obligatoria |
|---|---|---|
| `WORKER_SESSION_SECRET` | Generada tú mismo: `openssl rand -hex 32` | Sí — identifica al usuario logueado (cookie `app_session`) |
| `SPOTIFY_CLIENT_ID` | [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) → crea una app | Sí — login con Spotify (flujo PKCE, **no** hace falta el Client Secret) |
| `TMDB_API_KEY` | [TMDB → Settings → API](https://www.themoviedb.org/settings/api) | Sí — búsqueda y detalle de películas |
| `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey) | Sí — recomendaciones IA |
| `GROQ_API_KEY` | [Groq Console](https://console.groq.com/keys) | No — solo se usa como respaldo si Gemini falla; si no la pones, simplemente no hay ese respaldo |

**Importante sobre Spotify**: añade `https://<tu-worker>.workers.dev/api/auth/spotify/callback` como redirect URI en el dashboard de Spotify. Si la app sigue en "Development Mode", solo funciona para ~25 usuarios en la allowlist — pide "Extended Quota Mode" para que cualquiera pueda entrar (tarda unos días en aprobarse).

## 2. Base de datos D1

```bash
cd client
npx wrangler d1 create scenesbeats-db
```

Copia el `database_id` que te devuelve y pégalo en `client/wrangler.toml` (ya tiene el bloque `[[d1_databases]]` listo, solo falta ese ID). Luego aplica las migraciones:

```bash
npx wrangler d1 migrations apply scenesbeats-db --remote
```

## 3. Variables del cliente (opcional, solo local)

`client/.env` (copiado de `client/.env.example`) solo necesita `VITE_GIPHY_API_KEY` (opcional, para el selector de GIFs del chat) — todo lo demás se resuelve solo, sin variables de entorno, porque el propio Worker sirve tanto el frontend como la API desde el mismo origen.

## 4. Checklist antes de desplegar

- [ ] `npx wrangler d1 create scenesbeats-db` hecho, `database_id` copiado en `client/wrangler.toml`.
- [ ] `npx wrangler d1 migrations apply scenesbeats-db --remote` ejecutado.
- [ ] `WORKER_SESSION_SECRET` generado y puesto como Secret.
- [ ] App de Spotify creada, redirect URI añadido, Client ID puesto como Secret.
- [ ] API keys de TMDB y Gemini puestas como Secrets.
- [ ] (Opcional) API key de Groq como Secret, si quieres el respaldo cuando Gemini falle.

Ver `DEPLOYMENT.md` para los pasos completos, en orden.

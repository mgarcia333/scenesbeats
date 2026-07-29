# Despliegue a producción — ScenesBeats

Arquitectura: **un único Cloudflare Worker** (`client/`) sirve el frontend (React/Vite) y toda la API (favoritos, listas, amistades, chat, actividad, recomendaciones IA, Spotify, TMDB, Letterboxd), leyendo/escribiendo en **Cloudflare D1**. No hay servidor propio que mantener ni VM que aprovisionar.

```
Navegador
   │  https://scenesbeats.mgarciap.workers.dev
   ▼
Cloudflare Worker (client/worker.js)
   │  sirve / (React build) o despacha /api/* a las rutas en client/src/worker/
   ▼
Cloudflare D1 (client/migrations/0001_init.sql)
```

Revisa `ENV_SETUP.md` para la lista de credenciales antes de empezar.

## 1. Crear la base de datos D1

```bash
cd client
npx wrangler login   # si no lo has hecho ya
npx wrangler d1 create scenesbeats-db
```

Copia el `database_id` que imprime y pégalo en `client/wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "scenesbeats-db"
database_id = "pega-aquí-el-id"
```

Aplica el esquema:

```bash
npx wrangler d1 migrations apply scenesbeats-db --remote
```

## 2. Secretos

Vía dashboard (**Workers & Pages → tu Worker → Settings → Variables and Secrets**, marcados como "Secret") o por CLI:

```bash
npx wrangler secret put WORKER_SESSION_SECRET   # openssl rand -hex 32
npx wrangler secret put SPOTIFY_CLIENT_ID
npx wrangler secret put TMDB_API_KEY
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GROQ_API_KEY             # opcional, respaldo si Gemini falla
```

## 3. Spotify Developer Dashboard

1. Añade el redirect URI: `https://<tu-worker>.workers.dev/api/auth/spotify/callback`.
2. Si sigue en "Development Mode", solicita **Extended Quota Mode** cuanto antes (puede tardar varios días). Mientras tanto, añade manualmente a la allowlist a los usuarios de prueba (máx. ~25).
3. Como el login usa PKCE, **no hace falta el Client Secret** en ningún sitio.

## 4. Desplegar

### Opción A — Cloudflare Workers Builds (conectado a git, recomendado)

Si el Worker está conectado a tu repo (como ya lo tenías), en **Settings → Build**:

- **Root directory**: `client`
- **Build command**: `npm run build`
- **Deploy command**: `npx wrangler deploy`

Cada push a la rama configurada despliega solo. `client/wrangler.toml` ya trae un `[build] command = "npm run build"` como red de seguridad por si el "Build command" del dashboard no se aplicase.

### Opción B — Manual desde tu máquina

```bash
cd client
npm install
npm run deploy   # vite build && wrangler deploy
```

## 5. Migraciones en producción

Si añades tablas/columnas nuevas más adelante, recuerda aplicar la migración también en remoto:

```bash
npx wrangler d1 migrations apply scenesbeats-db --remote
```

## 6. Smoke tests

- Abrir el sitio, hacer login con Spotify de extremo a extremo.
- Cargar favoritos/listas, crear una lista, añadir un colaborador.
- Mandar un mensaje de chat y comprobar que aparece (con el retraso normal del sondeo, ~4s).
- Generar una recomendación IA (necesita `GEMINI_API_KEY` real).
- Con dos usuarios de prueba: confirmar que el usuario A no puede borrar/editar recursos del usuario B llamando directamente al endpoint (debe dar 401/403).
- DevTools → Network: confirmar que no hay ninguna conexión WebSocket (ya no existe Socket.io) y que el chat/feed/lista se siguen actualizando solos.

## Desarrollo local

Dos terminales, desde la raíz del repo:

```bash
npm run install:all     # una vez
cd client && npm run dev:worker   # terminal 1: wrangler dev en :8788 (API + D1 local)
npm run dev --prefix client       # terminal 2: Vite en :5171 (proxya /api a :8788)
```

`wrangler dev --local` simula D1 en disco sin necesitar el `database_id` real ni tocar la base de datos de producción — perfecto para desarrollar y probar sin miedo a romper nada.

## Mantenimiento

```bash
# Ver logs de producción
npx wrangler tail

# Consultar la base de datos D1 en remoto
npx wrangler d1 execute scenesbeats-db --remote --command "SELECT COUNT(*) FROM users"

# Redesplegar tras un cambio (si no usas Workers Builds conectado a git)
cd client && npm run deploy
```

## Sobre la arquitectura sin servidor propio

Esta migración sustituyó Node/Express/Socket.io + Laravel/MySQL por el propio Worker + D1. Los cambios de comportamiento más relevantes:

- **Tiempo real → sondeo (polling)**: chat, feed de actividad, listas colaborativas y "qué está escuchando un amigo ahora" se actualizan por sondeo periódico (4-20s según la vista) en vez de empuje instantáneo por WebSocket.
- **Indicador de "escribiendo..."**: eliminado — es la única función que no tenía un reemplazo razonable sin una conexión persistente (habría requerido Durable Objects, plan de pago de Workers).
- **Presencia online/offline**: aproximada por `users.last_seen_at` (se actualiza en cada request autenticada), no es un estado en tiempo real exacto.

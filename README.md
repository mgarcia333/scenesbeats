# 🎬 ScenesBeats

Red social para gente que le da igual de importancia al cine que a la música: conecta tu Spotify y tu Letterboxd, y la app cruza ambos mundos para recomendarte, chatea con amigos, crea listas colaborativas de pelis/canciones, y descubre qué está escuchando cada uno ahora mismo.

**Arquitectura actual: un único Cloudflare Worker, sin servidor propio.** No hay VM, no hay Docker en producción, no hay Node/Laravel/MySQL — todo vive en la capa gratuita de Cloudflare (Worker + D1). Este documento explica cómo funciona todo de verdad, no cómo funcionaba antes de la migración.

---

## 1. Arquitectura

```
Navegador (React 19 + Vite)
        │
        │  https://scenesbeats.mgarciap.workers.dev
        ▼
┌───────────────────────────────────────────────────┐
│         Cloudflare Worker (client/worker.js)       │
│                                                     │
│  · Sirve el build estático de React (ASSETS)       │
│  · Despacha /api/* a las rutas en                  │
│    client/src/worker/ (itty-router)                │
└───────────────┬─────────────────────────┬─────────┘
                │                         │
                ▼                         ▼
        Cloudflare D1                APIs externas
   (SQLite gestionado,            Spotify · TMDB · Groq
    client/migrations/)            Letterboxd (RSS)
```

Un único proceso hace de frontend estático **y** de API completa. No hay CORS que configurar (todo es el mismo origen), no hay servidor que se caiga a las 3 de la mañana, no hay factura de VPS.

### 1.1 Por qué así

El proyecto empezó como una arquitectura de microservicios más clásica (React + Node/Express/Socket.io + Laravel/MySQL, todo detrás de un VPS con Nginx). Esa versión sigue siendo válida como patrón, pero se abandonó por dos motivos concretos: la burocracia de mantener un servidor propio (parches, capacidad, certificados) y, sobre todo, que **Oracle Cloud (la opción gratuita que se intentó primero) no tenía capacidad disponible** para crear ninguna instancia, ni siquiera la más pequeña, tras muchos intentos en distintas franjas horarias. La migración a "todo Cloudflare" elimina esa dependencia por completo.

---

## 2. Cómo funciona cada pieza

### 2.1 Autenticación — tres caminos, un único resultado

Todos los caminos de login acaban emitiendo la misma cookie: **`app_session`**, httpOnly, firmada con HMAC-SHA256 (Web Crypto, `client/src/worker/session.js`) usando el secreto `WORKER_SESSION_SECRET`. Esa cookie es lo único que el backend necesita para saber quién eres en cualquier ruta protegida (`requireUser()` en `auth.js`, el equivalente directo de un middleware de auth).

- **Spotify (principal)** — flujo *Authorization Code + PKCE*, pensado para apps sin backend confidencial. El Worker genera un `code_verifier`/`code_challenge`, redirige a Spotify, y en el callback intercambia el código **sin Client Secret** (por eso solo hace falta `SPOTIFY_CLIENT_ID` como secreto, nunca el Client Secret). De paso, también monta la sesión de Spotify propiamente dicha (cookies `spotify_access_token`/`spotify_refresh_token`) para las llamadas a la API de Spotify.
- **Google** — login por popup (`@react-oauth/google`, flujo implícito, sin redirect). El navegador pide el perfil a Google directamente y se lo manda al Worker (`POST /api/auth/sync-google`), que crea/vincula el usuario y firma la cookie `app_session`.
- **Email + contraseña** — hash con **PBKDF2** (Web Crypto, `client/src/worker/password.js`) en vez de bcrypt, porque Workers no trae bcrypt nativo. 100.000 iteraciones, sal aleatoria por usuario.

El frontend además guarda una copia del usuario en `localStorage` (`AuthContext.jsx`) para no perder la sesión visualmente entre recargas — pero la fuente de verdad para cualquier acción que toque datos es siempre la cookie `app_session` en el servidor, nunca el `localStorage`.

### 2.2 Autorización — nadie puede tocar lo que no es suyo

Cada ruta que modifica datos comprueba propiedad explícitamente antes de actuar: borrar un favorito, editar una lista, aceptar una amistad, mandar un mensaje de chat... todo se resuelve contra el `user.id` que sale de la cookie firmada, **nunca** de un `user_id` que mande el propio cliente en el body o la query (eso sería un IDOR — cualquiera podría actuar en nombre de otro cambiando un número). Este es el patrón que se repite en los ~9 módulos de rutas bajo `client/src/worker/routes/`.

Las lecturas pensadas como públicas (perfil de usuario, feed de actividad de la comunidad, una lista compartible por link, el historial de un chat) se quedan abiertas a propósito — es contenido social, no privado.

### 2.3 Datos — Cloudflare D1 (SQLite)

Esquema completo en `client/migrations/0001_init.sql`. Tablas: `users`, `favorites`, `media_lists`, `media_list_items`, `media_list_collaborators`, `friendships`, `activities`, `chat_messages`, `recommendation_histories`, `now_playing`. Sin ORM — consultas SQL directas vía `env.DB.prepare(...).bind(...).all()/.first()/.run()`, con los `JOIN` necesarios resueltos a mano (con cuidado de no usar `SELECT *` en un `JOIN` con columnas que colisionan, como `id` en `users`+`friendships`).

### 2.4 Tiempo real — sondeo, no WebSockets

No hay Socket.io ni conexiones persistentes (un Worker no puede mantener una — no hay proceso vivo entre peticiones). Lo que antes era empuje instantáneo ahora es sondeo periódico desde el navegador, con un hook compartido (`client/src/hooks/usePolling.js`):

| Función | Antes (Socket.io) | Ahora | Intervalo |
|---|---|---|---|
| Mensajes de chat | evento `new_msg` | `GET /api/chat/:room` en bucle | ~4s |
| Feed de comunidad / solicitudes de amistad | eventos `new_activity`, `friend_request`, `friend_accepted` | `GET /api/activities` + `GET /api/friendships/pending` | ~20s |
| Colaboración en listas | evento `list_updated` | `GET /api/lists/:id` en bucle mientras la vista está abierta | ~10s |
| "Qué está escuchando un amigo ahora" | el servidor sondeaba Spotify por todos y emitía | cada navegador activo se auto-reporta (`POST /api/spotify/now-playing/ping`) y los demás leen (`GET /api/users/:id/now-playing`) | ~15s |
| Presencia online/offline | evento `user_status` | aproximado por `users.last_seen_at` (se actualiza en cada request autenticada); "online" = visto hace menos de 2 min | — |
| Indicador "escribiendo…" | evento `typing_status` | **eliminado** — es la única función sin un reemplazo razonable sin una conexión persistente (habría hecho falta Durable Objects, plan de pago) | — |

### 2.5 Recomendaciones con IA — Groq (Llama 3.3 70B)

`client/src/worker/ai.js` llama a la API de Groq (compatible con el formato de OpenAI, modo `json_object`) para generar recomendaciones. El *prompt engineering* real vive en `client/src/worker/routes/recommendations.js` — cuatro modos distintos (película desde música, música desde películas, híbrido, y "completar lista"), cada uno con su propio prompt cuidadosamente construido para evitar recomendar algo que el usuario ya tiene en favoritos (lista negra explícita en el prompt) y para no recomendar personas en vez de obras. El resultado se enriquece después con datos reales de TMDB (póster, sinopsis) y Spotify (metadatos de la canción).

### 2.6 Letterboxd

Sin API oficial — se parsea el feed RSS público (`https://letterboxd.com/<usuario>/rss/`) con un parser por regex hecho a medida (`client/src/worker/routes/movie.js`), no con una librería XML (evita depender de algo no garantizado en el runtime de Workers). Decodifica entidades HTML básicas y extrae título, año, nota, fecha de visionado y póster.

---

## 3. Stack técnico

| Capa | Tecnología |
|---|---|
| Frontend | React 19, Vite 7, Tailwind CSS 3, react-router-dom 7, i18next (ES/EN/CA) |
| Backend | Cloudflare Workers (JS/ESM), itty-router 5 |
| Base de datos | Cloudflare D1 (SQLite gestionado) |
| Auth | Spotify OAuth2 + PKCE, Google OAuth (popup), email/contraseña (PBKDF2) |
| IA | Groq (Llama 3.3 70B Versatile) |
| Datos de cine | TMDB, Letterboxd (RSS) |
| Datos de música | Spotify Web API |
| Despliegue | Wrangler, Cloudflare Workers Builds (CI conectado a git) |

Nada de Docker, Nginx, PM2, Redis, MySQL, PHP ni Node como servidor persistente en producción — todo eso pertenece a una versión anterior del proyecto y ya no existe en el repo.

---

## 4. Desarrollo local

```bash
git clone https://github.com/mgarcia333/scenesbeats.git
cd scenesbeats
npm run install:all
```

Dos terminales:

```bash
# Terminal 1 — el Worker completo (API + D1 simulado en disco, sin tocar producción)
cd client && npm run dev:worker

# Terminal 2 — Vite (proxya /api/* al Worker de arriba)
npm run dev --prefix client
```

Abre `http://localhost:5171`. `wrangler dev --local` emula D1 sin necesitar el `database_id` real ni credenciales de producción — perfecto para trastear sin miedo.

---

## 5. Despliegue a producción

Ver **[`ENV_SETUP.md`](./ENV_SETUP.md)** para la lista exacta de credenciales necesarias, y **[`DEPLOYMENT.md`](./DEPLOYMENT.md)** para el runbook paso a paso (crear la base de datos D1, poner los secretos, configurar Spotify/Google, desplegar).

Resumen de secretos que hacen falta en el Worker (`wrangler secret put <NOMBRE>`):

| Secreto | Para qué |
|---|---|
| `WORKER_SESSION_SECRET` | Firma la cookie `app_session` |
| `SPOTIFY_CLIENT_ID` | Login con Spotify (PKCE, sin Client Secret) |
| `TMDB_API_KEY` | Búsqueda y detalle de películas |
| `GROQ_API_KEY` | Recomendaciones con IA |

---

## 6. Referencia de la API

Todas las rutas cuelgan de `/api/*` y viven en `client/src/worker/routes/` (una ruta = un fichero por dominio, igual que un controlador). Listado por categoría — el detalle exacto de parámetros está en el propio código, que es corto y legible:

| Categoría | Rutas | Fichero |
|---|---|---|
| Auth | `/auth/spotify(/connect\|/callback)`, `/auth/me`, `/auth/spotify/status`, `/auth/logout`, `/auth/register`, `/auth/login`, `/auth/sync-google`, `/auth/sync-letterboxd` | `auth.js` |
| Favoritos | `GET/POST /favorites`, `DELETE /favorites/:id` | `routes/favorites.js` |
| Listas | `GET/POST /lists`, `GET/PUT/DELETE /lists/:id`, `POST/DELETE /lists/:id/items(/:itemId)`, `POST/DELETE /lists/:id/collaborators` | `routes/lists.js` |
| Amistades | `GET /friendships`, `GET /friendships/pending`, `POST /friendships`, `PUT/DELETE /friendships/:id` | `routes/friendships.js` |
| Actividad | `GET/POST /activities`, `GET /users/:id/activities` | `routes/activities.js` |
| Chat | `GET/POST /chat/:room_id` | `routes/chat.js` |
| Historial de recomendaciones | `GET/POST /recommendations/history` | `routes/recommendationHistory.js` |
| Usuarios | `GET /users/search`, `GET /users/suggestions`, `GET /users/:id`, `GET /users/:id/friends` | `routes/users.js` |
| Spotify | `top/:type`, `recently-played`, `audio-features`, `recommendations`, `search(-artists/-tracks/-albums)`, `track/:id`, `currently-playing`, `playlist` | `routes/spotify.js` |
| Películas / Letterboxd | `movie/search(-people)`, `movie/letterboxd/:username`, `movie/:id` | `routes/movie.js` |
| Now playing | `POST /spotify/now-playing/ping`, `GET /users/:id/now-playing` | `routes/nowPlaying.js` |
| Recomendaciones IA | `POST /recommendation/generate`, `GET /recommendation/trending`, `GET /recommendation/initial-data`, `POST /recommendation/generate-from-list`, `POST /recommendation/complete-list` | `routes/recommendations.js` |

---

## 7. Seguridad

- **Sin servidor propio expuesto** — solo existe el Worker de Cloudflare; no hay puertos, ni SSH, ni parches de sistema operativo que mantener.
- **Cookies httpOnly** para toda la identidad (Spotify + `app_session`) — inaccesibles desde JavaScript, mitiga XSS robando sesión.
- **Autorización por propiedad real** en cada ruta mutable, no solo autenticación (ver 2.2).
- **Sin contraseñas en texto plano** — PBKDF2 con sal aleatoria, 100k iteraciones.
- **Secretos nunca en el repo** — todos viven en el almacén de secretos de Cloudflare (`wrangler secret put`), fuera del control de versiones.
- **CSP implícita simplificada** — al ser todo el mismo origen, no hay CORS abierto hacia ningún dominio externo salvo las llamadas server-to-server explícitas (Spotify, TMDB, Groq, Letterboxd), que nunca exponen sus claves al navegador.

---

## 8. Limitaciones conocidas (aceptadas conscientemente)

- El chat y el feed tienen unos segundos de retraso (sondeo, no push) — aceptable para esta escala, revisar si algún día hace falta menos latencia (implicaría Durable Objects y plan de pago de Workers).
- No hay indicador de "escribiendo…" en el chat.
- La presencia online/offline es una aproximación (últimos 2 minutos de actividad), no un estado exacto en tiempo real.
- Groq es el único proveedor de IA — si tiene una caída, las recomendaciones fallan con un mensaje claro (no hay proveedor de respaldo configurado ahora mismo, aunque el código está preparado para añadir uno si hiciera falta).

---

## 9. Tests

```bash
npm run test --prefix client   # Vitest
npm run lint --prefix client   # ESLint
```

---

## Licencia

Copyright © 2026 ScenesBeats. Proyecto propietario.

# Despliegue a producción — ScenesBeats

Sin dominio propio: **`https://scenesbeats.mgarciap.workers.dev`** (Cloudflare Worker) es el único punto de entrada público. Sirve el frontend y hace de proxy hacia una VM de **Oracle Cloud** que corre Node + Laravel + MySQL vía Docker Compose. Revisa `ENV_SETUP.md` para las credenciales antes de empezar.

## Cómo encaja todo

```
Navegador
   │  https://scenesbeats.mgarciap.workers.dev
   ▼
Cloudflare Worker (client/worker.js)
   │  sirve /              -> build de React (client/dist)
   │  proxya /api/*        ─┐
   │  proxya /socket.io/*   │  fetch() por HTTP simple a ORACLE_HOST:80
   │  proxya /laravel-api/*─┘
   ▼
VM de Oracle Cloud (docker-compose.prod.yml)
   Nginx :80 -> api-node (Node/Express) / api-laravel (PHP-FPM) -> MySQL
```

El navegador solo habla con el Worker — nunca con Oracle directamente — así que todo es un único origen desde su punto de vista, y las cookies (`httpOnly`) funcionan sin trucos de CORS.

---

## Parte 1 — Backend en Oracle Cloud

### 1.1 Crear la VM

- Oracle Cloud → **Compute → Instances → Create Instance**.
- Shape recomendado: **Ampere A1** (Always Free — 4 OCPU / 24GB RAM, ARM). Alternativa x86: `VM.Standard.E2.1.Micro` (más justo de recursos).
- Imagen: Ubuntu 24.04 LTS.
- **Recomendado**: reserva la IP pública como "Reserved Public IP" (en vez de la efímera por defecto) para que no cambie si reinicias la instancia — el Worker apunta a esta IP a pelo, sin DNS de por medio.
- Anota la IP pública.

### 1.2 Abrir el puerto 80 — el gotcha típico de Oracle Cloud

Oracle Cloud bloquea el tráfico entrante **en dos capas independientes**; hay que abrir el puerto en ambas:

1. **Security List / Network Security Group** de la VCN (panel web de Oracle): regla de ingreso para el puerto 80 (TCP). Para más seguridad, en vez de `0.0.0.0/0` puedes restringirlo a los [rangos de IP de Cloudflare](https://www.cloudflare.com/ips/) — así solo el Worker (vía la red de Cloudflare) puede llegar a tu VM, no cualquiera que descubra la IP.
2. **Firewall del propio sistema operativo**:
   ```bash
   sudo iptables -I INPUT -p tcp --dport 80 -j ACCEPT
   sudo netfilter-persistent save
   ```

### 1.3 Instalar Docker y clonar el repo

```bash
sudo apt update && sudo apt upgrade -y
curl -fsSL https://get.docker.com | sudo sh
sudo apt install -y docker-compose-plugin git
git clone <tu-repo> scenesbeats
cd scenesbeats
```

### 1.4 Variables de entorno

```bash
cp .env.example .env
cp server/.env.production.example server/.env.production
cp laravel-api/.env.production.example laravel-api/.env.production
```

Edita los 3 ficheros siguiendo `ENV_SETUP.md` (todos usan `FRONTEND_URL=https://scenesbeats.mgarciap.workers.dev`, más las credenciales de Spotify/TMDB/Gemini, `DB_PASSWORD` y `APP_SESSION_SECRET`).

```bash
# APP_KEY (cópialo tal cual, con el prefijo "base64:")
docker run --rm -v "$(pwd)/laravel-api":/app -w /app composer:latest sh -c "composer install --no-dev --optimize-autoloader -q && php artisan key:generate --show"

# APP_SESSION_SECRET (pégalo igual en server/.env.production y laravel-api/.env.production)
openssl rand -hex 32
```

### 1.5 Build y arranque

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

### 1.6 Migraciones

```bash
docker compose -f docker-compose.prod.yml exec api-laravel php artisan migrate --force
docker compose -f docker-compose.prod.yml exec api-laravel php artisan storage:link
docker compose -f docker-compose.prod.yml exec api-laravel php artisan config:cache
docker compose -f docker-compose.prod.yml exec api-laravel php artisan route:cache
```

### 1.7 Comprobación directa (antes de meter el Worker de por medio)

```bash
curl http://<IP_ORACLE>/api/health
# {"status":"ok","service":"ScenesBeats API"}
```

Si esto no responde, arréglalo antes de seguir — el Worker fallará exactamente igual.

---

## Parte 2 — Frontend + proxy en Cloudflare Worker

Hay dos formas de desplegar el Worker. Si ya conectaste el repo a Cloudflare (Workers Builds, despliegue automático en cada push), usa la **Opción A**. Si prefieres desplegar tú mismo desde tu máquina, usa la **Opción B**.

### Opción A — Cloudflare Workers Builds (conectado a git)

Cloudflare necesita saber que el proyecto real vive en `client/`, no en la raíz del repo — si no, instala las dependencias equivocadas, nunca compila con Vite, y sirve el código fuente sin construir (error típico: `Failed to load module script... MIME type "text/jsx"`).

1. Dashboard de Cloudflare → **Workers & Pages → scenesbeats → Settings → Build**.
2. En **Build configuration**, pon exactamente:
   - **Root directory**: `client`
   - **Build command**: `npm run build`
   - **Deploy command**: `npx wrangler deploy`
3. En **Variables and Secrets** (del build, no del Worker en runtime — son para Vite en tiempo de compilación), añade:
   - `VITE_NODE_API_URL` = `https://scenesbeats.mgarciap.workers.dev`
   - `VITE_LARAVEL_API_URL` = `https://scenesbeats.mgarciap.workers.dev/laravel-api/api`
4. Edita `client/wrangler.toml` en el repo y sustituye `ORACLE_HOST` por la IP pública de tu VM de Oracle (paso 1.1) — hay que commitear y subir este cambio.
5. Guarda y lanza un nuevo deployment (push a la rama conectada, o "Retry deployment" desde el dashboard).

`client/wrangler.toml` ya trae un bloque `[build] command = "npm run build"` como red de seguridad, para que Wrangler compile el proyecto igualmente aunque el "Build command" del dashboard no se ejecute por alguna razón.

### Opción B — Manual desde tu máquina

```bash
cd client
npm install
npx wrangler login
```

Edita `client/wrangler.toml` con la IP de Oracle en `ORACLE_HOST`, crea `client/.env.production` (local, no se commitea):

```bash
cat > .env.production <<'EOF'
VITE_NODE_API_URL=https://scenesbeats.mgarciap.workers.dev
VITE_LARAVEL_API_URL=https://scenesbeats.mgarciap.workers.dev/laravel-api/api
EOF
```

```bash
npm run deploy
```

Esto ejecuta `vite build` (genera `client/dist`) y luego `wrangler deploy`, que sube tanto los assets estáticos como `worker.js` a `scenesbeats.mgarciap.workers.dev`.

---

## Parte 3 — Spotify Developer Dashboard

1. Añade el redirect URI: `https://scenesbeats.mgarciap.workers.dev/api/auth/spotify/callback`.
2. Si sigue en "Development Mode", solicita **Extended Quota Mode** cuanto antes (puede tardar días). Mientras tanto, añade manualmente a la allowlist a los usuarios de prueba (máx. ~25).

---

## Parte 4 — Smoke tests

- `https://scenesbeats.mgarciap.workers.dev/api/health` → `{"status":"ok",...}`.
- Abrir el sitio, hacer login con Spotify de extremo a extremo.
- DevTools → Network → confirma que las llamadas a `/laravel-api/api/...` llevan cabecera `Cookie` (mismo origen, no debería haber ningún error de CORS en consola).
- Cargar favoritos/listas, mandar un mensaje de chat y verlo llegar por WebSocket (el Worker también proxya `/socket.io/`).
- Con dos usuarios de prueba: confirma que el usuario A no puede borrar un favorito ni una lista del usuario B llamando directamente al endpoint (debe devolver 401/403).

## Checklist final

- [ ] `APP_DEBUG=false` en `laravel-api/.env.production`.
- [ ] `NODE_ENV=production` en `server/.env.production`.
- [ ] Backups periódicos del volumen `db_data` de MySQL.
- [ ] Security List de Oracle restringida a IPs de Cloudflare (opcional pero recomendado, ver 1.2).
- [ ] Extended Quota Mode de Spotify solicitado (o allowlist de prueba mientras tanto).

## Mantenimiento

```bash
# Backend — ver logs / redesplegar (en la VM de Oracle)
docker compose -f docker-compose.prod.yml logs -f api-node
docker compose -f docker-compose.prod.yml logs -f api-laravel
git pull && docker compose -f docker-compose.prod.yml up -d --build

# Frontend — con Workers Builds conectado a git, cada push a la rama
# configurada redespliega solo. Si despliegas manualmente (Opción B):
cd client && npm run deploy
```

## Nota sobre las limitaciones de esta arquitectura

Sin dominio propio, el hop Worker → Oracle viaja por HTTP simple (sin TLS) por la red pública — aceptable porque el navegador nunca toca esa IP directamente, pero es cifrado extremo-a-extremo peor que con un dominio propio y un certificado en el origen. Si más adelante compras un dominio, vale la pena volver al esquema con Cloudflare Pages + `api.tudominio.com` (Oracle) + certificado de origen, que es más robusto. Este documento seguirá funcionando como referencia si decides dar ese paso.

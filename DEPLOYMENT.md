# Despliegue a producción — ScenesBeats

Infraestructura: **frontend en Cloudflare Pages**, **backend (Node + Laravel + MySQL) en Oracle Cloud**, ambos bajo el dominio `scenesbeats.com`. Antes de empezar, revisa `ENV_SETUP.md` para la lista de credenciales.

## 0. Antes de tocar nada

- [ ] Dominio `scenesbeats.com` comprado y dado de alta en Cloudflare (nameservers apuntando a Cloudflare).
- [ ] Cuenta de Oracle Cloud creada.

---

## Parte 1 — Frontend en Cloudflare Pages

1. Cloudflare dashboard → **Workers & Pages → Create → Pages → Connect to Git** y selecciona el repo.
2. Build settings:
   - **Root directory**: `client`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
3. **Settings → Environment variables** (Production): añade `VITE_NODE_API_URL=https://api.scenesbeats.com` y `VITE_LARAVEL_API_URL=https://api.scenesbeats.com/laravel-api/api`. (El backend aún no existe en este punto — no pasa nada, Pages solo las usa como variables de build; podrás re-desplegar cuando el backend esté listo.)
4. Deploy. Cloudflare te da una URL `*.pages.dev` de prueba.
5. **Custom domains** → añade `scenesbeats.com` (y `www.scenesbeats.com` si quieres) — como el dominio ya está en tu cuenta de Cloudflare, el DNS se configura solo.

Cada `git push` a la rama de producción vuelve a desplegar automáticamente.

---

## Parte 2 — Backend en Oracle Cloud

### 2.1 Crear la VM

- Oracle Cloud → **Compute → Instances → Create Instance**.
- Shape recomendado: **Ampere A1** (Always Free — 4 OCPU / 24GB RAM, ARM). Alternativa x86 si prefieres: `VM.Standard.E2.1.Micro` (mucho más justo de recursos para Node+PHP-FPM+MySQL+Nginx a la vez).
- Imagen: Ubuntu 24.04 LTS (arm64 si eliges Ampere).
- Guarda la clave SSH y la IP pública.

### 2.2 Abrir puertos — el gotcha típico de Oracle Cloud

Oracle Cloud bloquea el tráfico entrante **en dos capas independientes**; hay que abrir 80/443 en ambas o no llegará tráfico:

1. **Security List / Network Security Group** de la VCN (en el panel web de Oracle): añade reglas de ingreso para `0.0.0.0/0` en los puertos 80 y 443 (TCP).
2. **Firewall del propio sistema operativo** (Ubuntu trae `iptables`/`netfilter-persistent` activo por defecto en las imágenes de Oracle):
   ```bash
   sudo iptables -I INPUT -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```

### 2.3 Instalar Docker

```bash
sudo apt update && sudo apt upgrade -y
curl -fsSL https://get.docker.com | sudo sh
sudo apt install -y docker-compose-plugin git
git clone <tu-repo> scenesbeats
cd scenesbeats
```

### 2.4 DNS en Cloudflare

DNS → registro `A`: `api.scenesbeats.com` → IP pública de la VM de Oracle, proxy (nube naranja) **activado**.

### 2.5 Certificado de origen de Cloudflare

Dashboard de Cloudflare → **SSL/TLS → Origin Server → Create Certificate** (incluye `api.scenesbeats.com`). En la VM:

```bash
mkdir -p nginx/certs
nano nginx/certs/origin.crt   # pega el certificado
nano nginx/certs/origin.key   # pega la clave privada
```

No se commitean (`nginx/certs/.gitignore`).

### 2.6 Variables de entorno

```bash
cp .env.example .env
cp server/.env.production.example server/.env.production
cp laravel-api/.env.production.example laravel-api/.env.production
```

Edita los 3 ficheros siguiendo `ENV_SETUP.md`:

- **`.env`** (raíz): `DOMAIN=api.scenesbeats.com`, `FRONTEND_URL=https://scenesbeats.com`, `DB_PASSWORD`, `DB_ROOT_PASSWORD`.
- **`server/.env.production`**: credenciales de Spotify/TMDB/Gemini, `APP_SESSION_SECRET`.
- **`laravel-api/.env.production`**: `APP_KEY`, `DB_PASSWORD` (igual que en `.env`), `FRONTEND_URL=https://scenesbeats.com`, y el mismo `APP_SESSION_SECRET`.

```bash
# APP_KEY (cópialo tal cual, con el prefijo "base64:")
docker run --rm -v "$(pwd)/laravel-api":/app -w /app composer:latest sh -c "composer install --no-dev --optimize-autoloader -q && php artisan key:generate --show"

# APP_SESSION_SECRET (pégalo igual en server/.env.production y laravel-api/.env.production)
openssl rand -hex 32
```

### 2.7 Spotify Developer Dashboard

1. Añade el redirect URI de producción: `https://api.scenesbeats.com/api/auth/spotify/callback`.
2. Si sigue en "Development Mode", solicita **Extended Quota Mode** cuanto antes (puede tardar días).

### 2.8 Build y arranque

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

### 2.9 Migraciones

```bash
docker compose -f docker-compose.prod.yml exec api-laravel php artisan migrate --force
docker compose -f docker-compose.prod.yml exec api-laravel php artisan storage:link
docker compose -f docker-compose.prod.yml exec api-laravel php artisan config:cache
docker compose -f docker-compose.prod.yml exec api-laravel php artisan route:cache
```

### 2.10 Cloudflare en modo estricto

**SSL/TLS → "Full (strict)"** para `api.scenesbeats.com` ahora que Nginx tiene un certificado de origen válido.

---

## Parte 3 — Smoke tests (con las dos partes ya desplegadas)

- `curl https://api.scenesbeats.com/api/health` → `{"status":"ok",...}`.
- Abrir `https://scenesbeats.com`, hacer login con Spotify de extremo a extremo.
- DevTools → Network → confirma que las llamadas a `https://api.scenesbeats.com/laravel-api/api/...` llevan cabecera `Cookie` y no hay errores de CORS en consola.
- Cargar favoritos/listas, mandar un mensaje de chat y verlo llegar por WebSocket.
- Con dos usuarios de prueba: confirma que el usuario A no puede borrar un favorito ni una lista del usuario B llamando directamente al endpoint (debe devolver 401/403).

## 4. Checklist final

- [ ] `APP_DEBUG=false` en `laravel-api/.env.production`.
- [ ] `NODE_ENV=production` en `server/.env.production`.
- [ ] Backups periódicos del volumen `db_data` de MySQL.
- [ ] Extended Quota Mode de Spotify solicitado (o allowlist de prueba mientras tanto).

## Mantenimiento

```bash
# Ver logs (en la VM de Oracle)
docker compose -f docker-compose.prod.yml logs -f api-node
docker compose -f docker-compose.prod.yml logs -f api-laravel

# Redesplegar el backend tras un cambio de código
git pull
docker compose -f docker-compose.prod.yml up -d --build

# El frontend se redespliega solo en cada push (Cloudflare Pages)

# Parar todo el backend
docker compose -f docker-compose.prod.yml down
```

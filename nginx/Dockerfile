# Reverse proxy only — the frontend is static and hosted separately on
# Cloudflare Pages (built straight from client/, no need to build it here).
FROM nginx:alpine

# TLS is terminated here using a Cloudflare Origin Certificate (free, valid
# 15 years, issued from the Cloudflare dashboard: SSL/TLS -> Origin Server ->
# Create Certificate). The cert/key are NOT baked into the image — they are
# mounted at runtime from ./nginx/certs (see docker-compose.prod.yml and
# DEPLOYMENT.md). This lets Cloudflare run in "Full (strict)" mode.

COPY nginx/default.conf /etc/nginx/conf.d/default.conf

EXPOSE 80 443
CMD ["nginx", "-g", "daemon off;"]

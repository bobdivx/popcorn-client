# Dockerfile multi-stage pour le frontend Astro Popcorn
# Build depuis la racine du repo : docker build -t popcorn-client .
# Coolify / DevForge : Build Pack = Dockerfile (chemin par défaut ./Dockerfile), port 80
# Compatible avec le builder Docker classique (sans BuildKit) utilisé par certains déploiements.
#
# La CI multi-arch n'utilise PAS ce fichier pour compiler sous QEMU : elle construit
# le site statique une fois sur le runner natif, puis docker/Dockerfile.runtime.
FROM node:22-alpine AS builder

# libc6-compat : modules natifs éventuels. coreutils : timeout GNU pour faire
# échouer un build bloqué avant le délai du job CI.
RUN apk add --no-cache libc6-compat coreutils

WORKDIR /app

# Copier les fichiers de dépendances d'abord (pour le cache Docker)
COPY package.json package-lock.json* .npmrc* ./

# Réduire les échecs réseau en CI
RUN npm config set fetch-retries 5 && \
    npm config set fetch-retry-mintimeout 20000 && \
    npm config set fetch-retry-maxtimeout 120000 && \
    npm config set fetch-timeout 300000

# Installer les dépendances (avec retry en cas d'échec réseau transitoire)
RUN npm ci || (echo "Retry npm ci after network failure..." && sleep 60 && npm ci)

# Copier le reste des fichiers source
COPY . .

# Garantir VERSION.json dans public/ (source de vérité runtime)
RUN node scripts/copy-version.js || true

# Builder l'application Astro. 20 min : un build natif tient en quelques minutes ;
# un blocage ne doit plus consommer le timeout de 90 min du workflow.
RUN timeout 20m npm run build

# Stage 2: Runtime avec nginx
FROM nginx:alpine

ARG APP_GIT_SHA=unknown
ARG APP_BUILD_REF=unknown

# Copier les fichiers statiques buildés depuis le stage builder
COPY --from=builder /app/dist /usr/share/nginx/html

# Configuration nginx : absolute_redirect off pour préserver le port dans les
# redirections (évite ERR_CONNECTION_REFUSED vers http://host/setup/ sans port).
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf

# Entrypoint : génère config.json depuis PUBLIC_BACKEND_URL (Docker) puis lance nginx
COPY docker/docker-entrypoint.sh /docker-entrypoint.sh
RUN chmod +x /docker-entrypoint.sh

EXPOSE 80 4326

ENV APP_GIT_SHA=${APP_GIT_SHA}
ENV APP_BUILD_REF=${APP_BUILD_REF}

ENTRYPOINT ["/docker-entrypoint.sh"]

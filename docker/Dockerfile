# Alias of the root Dockerfile for older CI/docs (`-f docker/Dockerfile`).
# Prefer building from the repository root: docker build -t popcorn-client .
# Compatible with the classic Docker builder (no BuildKit required).
FROM node:22-alpine AS builder

RUN apk add --no-cache libc6-compat coreutils

WORKDIR /app

COPY package.json package-lock.json* .npmrc* ./

RUN npm config set fetch-retries 5 && \
    npm config set fetch-retry-mintimeout 20000 && \
    npm config set fetch-retry-maxtimeout 120000 && \
    npm config set fetch-timeout 300000

RUN npm ci || (echo "Retry npm ci after network failure..." && sleep 60 && npm ci)

COPY . .

RUN node scripts/copy-version.js || true

RUN timeout 20m npm run build

FROM nginx:alpine

ARG APP_GIT_SHA=unknown
ARG APP_BUILD_REF=unknown

COPY --from=builder /app/dist /usr/share/nginx/html

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf

COPY docker/docker-entrypoint.sh /docker-entrypoint.sh
RUN chmod +x /docker-entrypoint.sh

EXPOSE 80 4326

ENV APP_GIT_SHA=${APP_GIT_SHA}
ENV APP_BUILD_REF=${APP_BUILD_REF}

ENTRYPOINT ["/docker-entrypoint.sh"]

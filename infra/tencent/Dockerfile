FROM node:24-bookworm-slim AS api
WORKDIR /app
COPY package*.json tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages
COPY infra/mysql ./infra/mysql
# Use the base image's Node binary and normalize private archive modes before npm ci.
RUN npm pkg delete devDependencies.node \
    && chmod -R a+rX package*.json tsconfig.base.json apps packages infra \
    && npm ci --no-audit --no-fund \
    && mkdir -p logs && chown node logs
USER node
RUN npm pkg get name && test -r apps/server/src/scripts/migrate.ts && test -w logs
CMD ["npm","start"]

FROM api AS build
USER root
RUN npm run build:web

FROM caddy:2-alpine AS web
COPY infra/tencent/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv

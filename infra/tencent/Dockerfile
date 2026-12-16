FROM node:24-bookworm-slim AS api
WORKDIR /app
COPY package*.json tsconfig.base.json ./
COPY apps ./apps
COPY packages ./packages
COPY infra/mysql ./infra/mysql
RUN npm ci --no-audit --no-fund && mkdir -p logs && chown node logs
USER node
CMD ["npm","start"]

FROM api AS build
USER root
RUN npm run build:web

FROM caddy:2-alpine AS web
COPY infra/tencent/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv

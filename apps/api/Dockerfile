FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,target=/root/.npm npm ci -w @fixmyjilla/api -w @fixmyjilla/shared --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build -w @fixmyjilla/api && npm prune --omit=dev -w @fixmyjilla/api -w @fixmyjilla/shared

FROM node:24-alpine
WORKDIR /app/apps/api
ENV NODE_ENV=production
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/apps/api/dist dist
COPY --from=build /app/apps/api/src/db/migrations migrations
COPY --from=build /app/apps/api/seed seed
COPY apps/api/package.json .
ENV MIGRATIONS_DIR=/app/apps/api/migrations SEED_DIR=/app/apps/api/seed
RUN mkdir -p /data/uploads && chown node:node /data/uploads
USER node
EXPOSE 4000
HEALTHCHECK --interval=5s --timeout=3s --start-period=10s CMD wget -qO- http://127.0.0.1:4000/readyz || exit 1
CMD ["node", "--enable-source-maps", "dist/server.js"]

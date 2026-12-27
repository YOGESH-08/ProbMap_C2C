FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,target=/root/.npm npm ci -w @fixmyjilla/web -w @fixmyjilla/shared --no-audit --no-fund
COPY tsconfig.base.json .
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN npm run build -w @fixmyjilla/web

FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080

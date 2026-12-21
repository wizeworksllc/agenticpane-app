# The website agenticpane.com: plain files, served by nginx.
# Build it from the project folder: docker build -f apps/site/Dockerfile .
FROM node:24-alpine AS build
WORKDIR /w
RUN npm install --global pnpm@10.9.0
COPY apps/site/workspace/ ./
COPY packages/brand packages/brand
COPY apps/site apps/site
COPY images/AgenticPane-Logo-Pack images/AgenticPane-Logo-Pack
RUN pnpm install --frozen-lockfile --filter @agenticpane/site... && pnpm --filter @agenticpane/site build

FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY apps/site/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /w/apps/site/dist /usr/share/nginx/html
EXPOSE 8080

# The cloud of AgenticPane: accounts, the relay, and the web app, at app.agenticpane.com.
# Build it from the project folder: docker build -f apps/cloud/Dockerfile .
FROM node:24-alpine AS build
WORKDIR /w
RUN npm install --global pnpm@10.9.0
# Every package file of the workspace, so the lock file matches. Only the cloud and the web app get installed.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/desktop/package.json apps/desktop/
COPY apps/site/package.json apps/site/
COPY packages packages
COPY images/AgenticPane-Logo-Pack/tokens.css images/AgenticPane-Logo-Pack/
# The web app shows the screens of the desktop app, with its logos. Only their source, not the desktop app itself.
COPY images/AgenticPane-Logo-Pack/logos/svg images/AgenticPane-Logo-Pack/logos/svg
COPY images/AgenticPane-Logo-Pack/marks/svg images/AgenticPane-Logo-Pack/marks/svg
COPY apps/desktop/src apps/desktop/src
COPY apps/cloud apps/cloud
COPY apps/web apps/web
RUN pnpm install --frozen-lockfile --filter @agenticpane/cloud... --filter @agenticpane/web... \
 && pnpm --filter @agenticpane/web build \
 && pnpm --filter @agenticpane/cloud bundle

FROM node:24-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 WEB_DIR=/app/web
WORKDIR /app
COPY --from=build /w/apps/cloud/dist/cloud.mjs ./cloud.mjs
COPY --from=build /w/apps/web/dist ./web
USER node
EXPOSE 8787
CMD ["node", "cloud.mjs"]

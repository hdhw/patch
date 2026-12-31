# Two images from one file: "backend" runs the API, the worker and the migrations. "web" runs the site.
FROM node:26-slim AS base
RUN npm install -g pnpm@12.31.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/github/package.json packages/github/
COPY packages/ai/package.json packages/ai/
COPY packages/engine/package.json packages/engine/
COPY tools/devstack/package.json tools/devstack/

FROM base AS backend-deps
RUN pnpm install --frozen-lockfile --prod --filter-prod "@patch/api..." --filter-prod "@patch/worker..."
COPY packages packages
COPY apps/api apps/api
COPY apps/worker apps/worker

# Node runs the TypeScript sources directly, so there is no build step.
FROM node:26-slim AS backend
ENV NODE_ENV=production
WORKDIR /app
COPY --from=backend-deps /app ./
USER node
CMD ["node", "apps/api/src/main.ts"]

FROM base AS web-build
RUN pnpm install --frozen-lockfile --filter "@patch/web..."
COPY packages/core packages/core
COPY apps/web apps/web
ARG APP_URL
ENV APP_URL=$APP_URL NEXT_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1 API_INTERNAL_URL=http://api:4000
RUN pnpm --filter @patch/web build

FROM node:26-slim AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=web-build /app/apps/web/.next/standalone ./
COPY --from=web-build /app/apps/web/.next/static apps/web/.next/static
COPY --from=web-build /app/apps/web/content apps/web/content
USER node
CMD ["node", "apps/web/server.js"]

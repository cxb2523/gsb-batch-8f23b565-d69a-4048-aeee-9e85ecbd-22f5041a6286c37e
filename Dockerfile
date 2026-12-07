# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/physics/package.json packages/physics/
COPY packages/game-core/package.json packages/game-core/
COPY packages/server/package.json packages/server/

RUN npm ci

COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8787
ENV HOST=0.0.0.0
ENV STATIC_DIR=/app/dist

COPY package.json package-lock.json ./
COPY packages/physics/package.json packages/physics/
COPY packages/game-core/package.json packages/game-core/
COPY packages/server/package.json packages/server/

RUN npm ci --omit=dev

COPY --from=build /app/dist ./dist
COPY --from=build /app/packages ./packages

EXPOSE 8787
CMD ["npx", "tsx", "packages/server/src/index.ts"]

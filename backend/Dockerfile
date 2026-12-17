# Build context = repo root (see infra/docker-compose.yml). argon2 ships prebuilt binaries for linux x64/arm64 (glibc), hence node:22-slim, not alpine.
FROM node:22-slim AS build
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npx tsc -p . && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app/backend
COPY --from=build /app/backend/node_modules ./node_modules
COPY --from=build /app/backend/dist ./dist
COPY backend/package.json ./
COPY data /app/data
USER node
EXPOSE 8000
CMD ["node", "dist/server.js"]

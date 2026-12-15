# syntax=docker/dockerfile:1
FROM --platform=linux/amd64 node:24-slim AS builder
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
COPY src ./src
RUN npm run build

FROM --platform=linux/amd64 node:24-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
ENV NODE_ENV=production
ENV PORT=3000
ENV SIMHOURS_WORKDIR=/tmp/simhours-workdir
EXPOSE 3000
CMD ["node", "dist/index.js"]

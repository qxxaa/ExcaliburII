FROM oven/bun:1.4.4-alpine AS builder
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
RUN bun run build

FROM oven/bun:1.4.4-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/dist/main.js ./dist/main.js
USER bun
EXPOSE 4141
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -Y off --spider -q "http://127.0.0.1:${PORT:-4141}/" || exit 1
CMD ["bun", "run", "dist/main.js"]

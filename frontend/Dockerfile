FROM oven/bun:1.3.8 AS deps
WORKDIR /app

COPY package.json bun.lock ./
COPY frontend/package.json ./frontend/package.json
COPY sdk/package.json ./sdk/package.json
RUN bun install --frozen-lockfile

FROM deps AS builder
WORKDIR /app
COPY . .
RUN bun run --filter '@zshield/sdk' build && bun run --filter 'zshield-frontend' build

FROM oven/bun:1.3.8 AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/bun.lock ./bun.lock
COPY --from=builder /app/frontend ./frontend
COPY --from=builder /app/sdk ./sdk

EXPOSE 3000
CMD ["bun", "run", "--cwd", "frontend", "start", "--hostname", "0.0.0.0", "--port", "3000"]


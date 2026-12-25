# ── Build Stage ───────────────────────────────────────────────────────
#
# On the machine's own architecture whatever the image is for: the compiled
# JavaScript is the same for all of them, and an emulated compiler is slow.

FROM --platform=$BUILDPLATFORM node:26-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src

RUN npm run build

# ── Production Stage ──────────────────────────────────────────────────

FROM node:26-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist

EXPOSE 3000

USER node

CMD ["node", "dist/index.js"]

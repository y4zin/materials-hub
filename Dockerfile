FROM node:22-alpine AS builder

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:22-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/scripts/serve.mjs ./scripts/serve.mjs
COPY --from=builder /app/scripts/state-store.mjs ./scripts/state-store.mjs

EXPOSE 3000
CMD ["node", "scripts/serve.mjs"]

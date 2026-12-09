FROM node:24-slim

# OpenSSL is needed by the Prisma CLI (migrations)
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies (postinstall runs `prisma generate`, so the schema must be present)
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci && npm cache clean --force

COPY src ./src

ENV NODE_ENV=production PORT=4000
EXPOSE 4000
USER node

# Apply pending migrations, then start the API
CMD ["sh", "-c", "npx prisma migrate deploy && node src/server.js"]

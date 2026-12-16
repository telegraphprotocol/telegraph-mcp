FROM node:22-slim AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src/ ./src/
RUN npm run build

# Stdio by default (`docker run -i`, as MCP clients and directory checks start it). `serve` runs the hosted mode:
# Streamable HTTP on PORT, each request with the user's own Anjoman API key (see src/http-server.ts).
FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY guides/ ./guides/
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 TELEGRAPH_HOME=/home/node/.telegraph
RUN mkdir -p /home/node/.telegraph && chown node:node /home/node/.telegraph
# The daily count per key lives here; keep it on a volume so a restart does not reset it.
VOLUME ["/home/node/.telegraph"]
USER node
EXPOSE 3000
ENTRYPOINT ["node", "dist/index.js"]

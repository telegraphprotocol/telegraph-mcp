FROM node:22-slim AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src/ ./src/
RUN npm run build

# Hosted: Streamable HTTP on PORT, each request with the user's own Anjoman API key (see src/http-server.ts).
FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY guides/ ./guides/
ENV NODE_ENV=production TELEGRAPH_MCP_TRANSPORT=http HOST=0.0.0.0 PORT=3000 TELEGRAPH_HOME=/home/node/.telegraph
RUN mkdir -p /home/node/.telegraph && chown node:node /home/node/.telegraph
# The daily count per key lives here; keep it on a volume so a restart does not reset it.
VOLUME ["/home/node/.telegraph"]
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["node", "dist/index.js"]

# __NAME__: Node 22, no npm dependencies.
FROM node:22-alpine
ENV NODE_ENV=production PORT=__PORT__ DATA_DIR=/data
WORKDIR /app
COPY package.json server.js ./
COPY server ./server
COPY public ./public
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE __PORT__
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:__PORT__/healthz || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]

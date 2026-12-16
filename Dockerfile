# The Hub: Node 22, no npm dependencies.
FROM node:22-alpine
ENV NODE_ENV=production PORT=8686 DATA_DIR=/data
WORKDIR /app
COPY package.json server.js ./
COPY server ./server
COPY public ./public
COPY design ./design
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8686
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:8686/healthz || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]

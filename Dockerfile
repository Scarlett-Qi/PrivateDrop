FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 DATA_DIR=/data
RUN mkdir -p /data && chown node:node /data && chmod 700 /data
COPY package.json package-lock.json /app/
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY server.mjs live.mjs /app/
COPY public/ /app/public/
COPY QR-LICENSE.txt JSQR-LICENSE.txt /app/
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=4s --retries=3 --start-period=5s CMD ["node", "-e", "fetch('http://127.0.0.1:8787/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","server.mjs"]

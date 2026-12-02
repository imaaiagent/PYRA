FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi
COPY --chown=node:node . .
USER node
ENV NODE_ENV=production
EXPOSE 8080
CMD ["node","server.mjs"]

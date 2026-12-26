ARG NODE_IMAGE=node:24.14.1-alpine3.23
FROM ${NODE_IMAGE}

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    TZ=Asia/Shanghai

COPY package.json ./
COPY server ./server
COPY public ./public
COPY docs ./docs
COPY reference ./reference

RUN mkdir -p /app/data/uploads/logos

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]

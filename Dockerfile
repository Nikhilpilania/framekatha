FROM node:22-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg fonts-noto-core \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
ENV PUPPETEER_SKIP_DOWNLOAD=true
RUN npm ci --omit=dev

COPY src ./src
COPY bin ./bin
COPY examples ./examples
COPY skills ./skills

CMD ["node", "bin/framekatha-mcp.js"]

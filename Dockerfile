FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production HOME=/root DESK_HOME=/root
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates wget curl \
      fonts-liberation fonts-noto-core fonts-noto-color-emoji \
      bash nano git htop procps \
 && wget -q -O /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
 && apt-get install -y --no-install-recommends /tmp/chrome.deb \
 && rm -rf /tmp/chrome.deb /var/lib/apt/lists/*
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        git \
        curl \
        openssl \
        wget \
        python3 \
        python3-dev \
        python3-pip \
        ffmpeg \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY package.json server.js ./
COPY public ./public
EXPOSE 8080
CMD ["node", "server.js"]

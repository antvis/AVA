FROM node:24.21.0-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium fonts-noto-cjk python3 python3-venv tmux \
    && rm -rf /var/lib/apt/lists/*
RUN --mount=type=cache,target=/root/.npm npm install --global --omit=dev --fetch-retries=4 --maxsockets=3 --registry=https://registry.npmjs.org @antv/ava@4.0.7 \
    && ava --help >/dev/null
RUN --mount=type=cache,target=/root/.npm npm install --prefix /opt/ava-render --omit=dev --no-audit --no-fund --registry=https://registry.npmjs.org playwright-core@1.65.2
COPY check-render.cjs /opt/ava-render/check.cjs
WORKDIR /app
COPY input/ ./input/

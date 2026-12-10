FROM node:24.21.0-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv tmux \
    && rm -rf /var/lib/apt/lists/*
RUN --mount=type=cache,target=/root/.npm npm install --global --omit=dev --fetch-retries=4 --maxsockets=3 --registry=https://registry.npmjs.org @antv/ava@4.0.7 \
    && ava --help >/dev/null
RUN python3 -m venv /opt/analysis && /opt/analysis/bin/pip install --no-cache-dir openpyxl==3.1.5
ENV PATH="/opt/analysis/bin:${PATH}"
WORKDIR /app
COPY input/ ./input/

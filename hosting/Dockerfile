# Hosted demo network for the live site: a Monad mainnet copy (anvil fork) with Valva + ValvaCash
# deployed and demo positions prepared, behind a small JSON-RPC proxy.
#   /rpc                 public, read + eth_sendRawTransaction only (browser wallets)
#   /admin/$ADMIN_TOKEN  full anvil RPC (server only: Vercel's DEMO_ADMIN_RPC)
#   /addresses           deployed Valva / ValvaCash addresses
# Uses anvil's public test keys only. No real funds anywhere.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git curl ca-certificates && rm -rf /var/lib/apt/lists/*
ARG FOUNDRY_VERSION=stable
RUN curl -sSL "https://github.com/foundry-rs/foundry/releases/download/${FOUNDRY_VERSION}/foundry_${FOUNDRY_VERSION}_linux_amd64.tar.gz" | tar -xz -C /usr/local/bin forge anvil cast
ARG REPO=https://github.com/mertbuzluk/valva
ARG REF=main
RUN git clone --depth 1 --branch "$REF" --recurse-submodules --shallow-submodules "$REPO" /app
WORKDIR /app
RUN npm ci --no-audit --no-fund && cd contracts && forge build
ENV MONAD_RPC=https://rpc.monad.xyz
EXPOSE 8080
CMD ["node", "hosting/start.mjs"]

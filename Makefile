# Valva — one-command local demo (spec 22.5): git clone · cp .env.example .env · make demo
# Needs Foundry (forge, anvil) and Node.js 20+. No secrets needed: public Monad RPC + anvil test keys.

SHELL := /bin/bash
MONAD_RPC ?= $(shell grep -E '^MONAD_RPC=' .env 2>/dev/null | cut -d= -f2- | grep . || echo https://rpc.monad.xyz)
FORK_RPC  ?= http://127.0.0.1:8545
# anvil's public test key #0 (never holds real funds)
ANVIL_PK  := 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
PING      := curl -s -X POST -H 'content-type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' $(FORK_RPC)

.PHONY: demo install build test fork fork-bg deploy-local positions toplu-tur keeper web slither

demo: install build fork-bg deploy-local positions web

install:
	git submodule update --init --recursive
	npm install

build:
	cd contracts && forge build --sizes
	node tools/gen-abi.mjs

## Tests against a live copy of Monad mainnet (T48: no mocks of Aave or Morpho)
test:
	cd contracts && forge test --fork-url $(MONAD_RPC) -vv

fork:
	MONAD_RPC=$(MONAD_RPC) ./scripts/fork.sh

fork-bg:
	@if ! $(PING) >/dev/null 2>&1; then \
		echo "starting anvil fork of Monad mainnet…"; \
		(MONAD_RPC=$(MONAD_RPC) nohup ./scripts/fork.sh > .anvil.log 2>&1 &); \
		for i in $$(seq 1 60); do sleep 1; $(PING) >/dev/null 2>&1 && break; done; \
	fi
	@echo "fork ready at $(FORK_RPC)"

deploy-local:
	mkdir -p deployments && cd contracts && DEPLOY_NAME=local MIN_ORDER_AGE=1 forge script script/Deploy.s.sol --rpc-url $(FORK_RPC) --broadcast --private-key $(ANVIL_PK) -q
	@echo "Valva: $$(node -p 'require("./deployments/local.json").valva')"

positions:
	DEMO_BACKEND=anvil DEMO_ADMIN_RPC=$(FORK_RPC) DEPLOY_NAME=local CASH_ADDRESS=$$(node -p 'require("./deployments/local.json").cash') npx tsx scripts/setup-positions.ts --ayse 6 --burak 6

toplu-tur:
	DEMO_BACKEND=anvil DEMO_ADMIN_RPC=$(FORK_RPC) DEPLOY_NAME=local npx tsx scripts/toplu-tur.ts --n 50

keeper:
	DEMO_BACKEND=anvil DEMO_ADMIN_RPC=$(FORK_RPC) DEPLOY_NAME=local npx tsx scripts/keeper.ts

web:
	@echo "RADAR: http://localhost:3000/radar"
	cd web && DEMO_BACKEND=anvil DEMO_ADMIN_RPC=$(FORK_RPC) NEXT_PUBLIC_DEMO_RPC=$(FORK_RPC) \
		NEXT_PUBLIC_VALVA_ADDRESS=$$(node -p 'require("../deployments/local.json").valva') \
		NEXT_PUBLIC_CASH_ADDRESS=$$(node -p 'require("../deployments/local.json").cash') \
		MONAD_RPC=$(MONAD_RPC) npx next dev

slither:
	cd contracts && slither . --filter-paths "lib|test|script"

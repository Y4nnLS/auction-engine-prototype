# Auction Engine — Local Prototype

Real-time auction engine via WebSocket, featuring auto-bid with maximum ceiling, optimistic concurrency control, and persistence on DynamoDB Local. Serverless-inspired architecture running locally with Terraform + Docker.

---

## Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 20 + TypeScript |
| HTTP/WS Server | Fastify + @fastify/websocket |
| Persistence | DynamoDB Local |
| Auth | Local auth mock with JWT + JWKS |
| Infrastructure | Terraform + Docker provider |
| Package manager | pnpm (workspaces) |
| Tests | Vitest (e2e) |

---

## Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) running
- [Terraform](https://developer.hashicorp.com/terraform/install) >= 1.6.0
- [Node.js](https://nodejs.org/) >= 20
- [pnpm](https://pnpm.io/installation) >= 10

---

## Starting the environment

```bash
# 1. Install dependencies
pnpm install

# 2. Bring up the full stack (DynamoDB Local + Auth mock + Auction Engine)
pnpm infra:up
```

This runs `terraform apply -auto-approve` inside the `infra/` folder and starts 4 containers:

| Container | Port | Description |
|---|---|---|
| `auction-engine-prototype-dynamodb-local` | 8000 | DynamoDB Local (in-memory) |
| `auction-engine-prototype-dynamodb-bootstrap` | — | Creates tables then exits |
| `auction-engine-prototype-auth-mock` | 3002 | Auth mock with JWT + JWKS |
| `auction-engine-prototype-auction-engine` | 3001 | Auction Engine WebSocket server |

### Verify the stack is running

```bash
# Engine health
curl http://localhost:3001/health

# DynamoDB health (lists created tables)
curl http://localhost:3001/health/dynamodb

# Auth mock health
curl http://localhost:3002/health
```

---

## Stopping the environment

```bash
pnpm infra:down
```

Since DynamoDB Local runs in `-inMemory` mode, all data is lost when the stack is destroyed.

---

## Running e2e tests

With the stack running:

```bash
pnpm test:engine
```

Watch mode during development:

```bash
pnpm test:engine:watch
```

Tests cover: connection, subscribe/unsubscribe, manual bidding, concurrency, idempotency, auto-bid, and auction lifecycle.

---

## Available scripts

```bash
pnpm infra:up           # terraform apply
pnpm infra:down         # terraform destroy
pnpm infra:plan         # terraform plan (dry-run)

pnpm dev:engine         # auction-engine in dev mode (hot reload)
pnpm dev:auth           # auth-mock in dev mode (hot reload)

pnpm local:seed         # seed with sample data
pnpm local:reset        # reset tables + seed
pnpm local:recreate     # infra:down + infra:up + seed

pnpm test:engine        # run e2e tests once
pnpm test:engine:watch  # run e2e tests in watch mode
```

---

## Project structure

```
auction-engine-prototype/
├── apps/
│   ├── auction-engine/          # Main engine
│   │   └── src/
│   │       ├── server.ts        # Fastify entrypoint
│   │       ├── core.ts          # InMemorySocketHub
│   │       ├── auth.ts          # AuthService + AuthorizationService
│   │       ├── config.ts        # Env, DynamoDB clients and table definitions
│   │       ├── contracts.ts     # Command parsing and wire event builders
│   │       ├── routes/          # HTTP and WebSocket routes
│   │       ├── services/        # BiddingService, AutoBidService, etc.
│   │       ├── repositories/    # DynamoDB access layer
│   │       ├── types/           # TypeScript types
│   │       └── utils/           # Key builders and helpers
│   └── auth-mock/               # Local auth mock
│       └── src/
│           ├── server.ts        # JWT + JWKS endpoints
│           └── auth.ts          # Token generation and validation
├── infra/
│   ├── main.tf                  # Docker containers
│   ├── variables.tf             # Configurable variables
│   ├── outputs.tf               # Service URLs
│   ├── providers.tf             # kreuzwerker/docker provider
│   ├── docker/
│   │   ├── Dockerfile.auction-engine
│   │   └── Dockerfile.auth-mock
│   └── scripts/
│       └── bootstrap-dynamodb.sh  # Table creation
├── tests/
│   ├── e2e/                     # Test suites by domain
│   └── helpers/                 # WS clients, debug and auth helpers
├── scripts/
│   ├── seed-local.ts
│   └── reset-local.ts
├── package.json                 # Workspace root scripts
└── vitest.config.ts
```

---

## Debug endpoints (development only)

| Method | Endpoint | Description |
|---|---|---|
| GET | `/health` | Engine status |
| GET | `/health/dynamodb` | DynamoDB status + table list |
| GET | `/debug/auction-state/:auctionId` | Current auction state |
| GET | `/debug/bid-log/:auctionId` | Bid log for an auction |
| GET | `/debug/auto-bids/:auctionId` | Auto-bid configurations |
| GET | `/debug/auto-bid/:auctionId/:bidderId` | Auto-bid for a specific bidder |
| GET | `/debug/connection/:connectionId` | Connection metadata and subscriptions |
| POST | `/debug/seed-sample-data` | Seed sample data |
| POST | `/debug/reset-auction` | Reset and re-seed an auction |

---

## Manual test client

Open `apps/auction-engine/src/examples/ws-client-manual.html` in your browser with the stack running to interactively test all scenarios.

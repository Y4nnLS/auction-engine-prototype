# Contributing — Auction Engine

## Prerequisites

- Node.js >= 20
- pnpm >= 10
- Docker Desktop
- Terraform >= 1.6.0

```bash
pnpm install
```

---

## Development workflow

### 1. Start the local stack

```bash
pnpm infra:up
```

### 2. Develop with hot reload

In separate terminals:

```bash
# Terminal 1 — auction-engine
pnpm dev:engine

# Terminal 2 — auth-mock (if changing auth logic)
pnpm dev:auth
```

> In `dev` mode, code runs directly via `tsx` without compiling. The Docker image is not rebuilt — use `pnpm infra:down && pnpm infra:up` to test changes that affect the container build.

### 3. Run the tests

```bash
pnpm test:engine
```

Watch mode during development:

```bash
pnpm test:engine:watch
```

### 4. Reset the test environment

```bash
pnpm local:reset        # reset tables + seed
pnpm local:recreate     # destroy + recreate stack + seed
```

---

## Folder structure

```
apps/auction-engine/src/
├── server.ts                        # Fastify bootstrap, manual DI, and startup
├── core.ts                          # InMemorySocketHub
├── auth.ts                          # AuthService + AuthorizationService
├── config.ts                        # Env, DynamoDB clients, table names and definitions
├── contracts.ts                     # Client message parsing and wire event builders
├── ensure-tables.ts                 # Ensures tables exist on startup
├── routes/
│   ├── server.health.routes.ts      # GET /health and /health/dynamodb
│   ├── server.debug.routes.ts       # Debug endpoints for testing
│   └── server.websocket.routes.ts   # Main WS route and command handlers
├── services/
│   ├── core.services.ts             # SubscriptionService, BiddingService, AutoBidService, AuctionLifecycleService
│   └── server.runtime.service.ts   # broadcastWireEvents, syncSocketHubSubscriptions, ensureAuctionSubscription
├── repositories/
│   └── core.repositories.ts        # AuctionStateRepository, BidLogRepository, ConnectionRegistryRepository, AutoBidConfigRepository
├── types/
│   ├── core.types.ts                # Domain entities and internal events
│   ├── contracts.types.ts           # Wire contract types (WireEvent, CommandEnvelope)
│   └── server.types.ts             # ServerDependencies, ConnectedSocketContext, HTTP types
└── utils/
    ├── core.utils.ts                # Key builders and subscription normalization
    ├── contracts.utils.ts           # buildBaseEnvelope, parseCommand helpers, normalizeSource
    ├── server.utils.ts              # extractDealerIdFromSnapshot, buildIdentityMismatchError
    └── utils.ts                     # isObject, normalizeStringArray, chunkArray
```

---

## Code conventions

### TypeScript

- Avoid explicit `any` — exception allowed only for DynamoDB result casts (`result.Item as Type`)
- Explicit return types on public service and repository methods
- Discriminated union types for events and results (`{ ok: true; ... } | { ok: false; error: ... }`)
- Never throw exceptions in business flows — return typed results instead

```typescript
// ✅ correct
async function placeBid(params): Promise<PlaceBidResult> {
  // ...
  return { accepted: false, bidRejected: { ... } };
}

// ❌ avoid
async function placeBid(params): Promise<void> {
  throw new BidRejectedError("MIN_INCREMENT_NOT_REACHED");
}
```

### Repositories

- Each repository accesses **only its own table**
- No business logic in repositories — only read/write/delete operations
- Key builders live in `core.utils.ts` — never build key strings inline in repositories

```typescript
// ✅ correct
Key: {
  pk: buildAuctionStatePk(auctionId),
  sk: AUCTION_STATE_SK,
}

// ❌ avoid
Key: {
  pk: `AUC#${auctionId}`,
  sk: "STATE",
}
```

### Services

- Services receive repositories via constructor (manual injection in `server.ts`)
- `AutoBidService` is the only service with internal state (`auctionResolutionVersions`, `runningResolutions`)
- Never access `dynamoDbDocumentClient` directly in services — always go through a repository

### Events

- Internal events (`core.types.ts`) are the engine's internal language
- Wire events (`contracts.types.ts`) are the public WebSocket contract
- Conversion happens **exclusively** in `contracts.ts` via `mapInternalEventToWireEvent`
- Never construct wire payloads manually outside of `contracts.ts`

### Key builders

All key prefixes are centralized in `core.utils.ts`. To add a new entity:

```typescript
// 1. Define the prefix as a constant
export const NEW_ENTITY_SK = "MY_ENTITY" as const;

// 2. Create the builder
export function buildNewEntityPk(entityId: string): string {
  return `ENTITY#${entityId}`;
}
```

---

## Adding a new WebSocket command

1. **Define the type** in `contracts.types.ts`:

```typescript
export type MyCommandEnvelope = {
  action: "myCommand";
  data: {
    auctionId: string;
    // ...
  };
};
```

2. **Add the parser** in `contracts.utils.ts`:

```typescript
export function parseMyCommand(parsed: unknown): MyCommandEnvelope | null {
  const data = getObjectData(parsed);
  if (!data) return null;
  const auctionId = getRequiredString(data, "auctionId");
  if (!auctionId) return null;
  return { action: "myCommand", data: { auctionId } };
}
```

3. **Register in the switch** in `contracts.ts` inside `parseClientCommand`:

```typescript
case "myCommand":
  return parseMyCommand(parsed);
```

4. **Implement the handler** in `server.websocket.routes.ts`:

```typescript
async function handleMyCommand(deps, params) {
  // logic
}
```

5. **Add the dispatch** in `handleParsedCommand`:

```typescript
if (command.action === "myCommand") {
  await handleMyCommand(deps, { context, data: command.data });
  return;
}
```

6. **Add the type to the union** in `contracts.types.ts`:

```typescript
export type ClientCommandEnvelope =
  | SubscribeCommandEnvelope
  | /* ... */
  | MyCommandEnvelope;
```

---

## Adding a new emitted event

1. **Define the internal type** in `core.types.ts` and add to the `ServerEvent` union
2. **Define the wire type** in `contracts.types.ts` and add to the `WireServerEvent` union
3. **Create the wire builder** in `contracts.ts`:

```typescript
export function buildMyEvent(event: MyEvent): WireMyEvent {
  return buildBaseEnvelope({
    type: "myEvent",
    auctionId: event.auctionId,
    // ...
    payload: { ... },
  });
}
```

4. **Add the mapping** in `mapInternalEventToWireEvent` in `contracts.ts`

---

## Adding a new DynamoDB table

1. **Define the name** in `TABLE_NAMES` in `config.ts`
2. **Add the definition** in `TABLE_DEFINITIONS` in `config.ts`
3. **Update the bootstrap script** in `infra/scripts/bootstrap-dynamodb.sh`
4. **Create the repository** in `repositories/core.repositories.ts`
5. **Create key builders** in `utils/core.utils.ts`
6. **Add types** in `types/core.types.ts`
7. **Inject the repository** in `server.ts` and in `ServerDependencies` in `server.types.ts`

---

## Tests

E2e tests are in `tests/e2e/` organized by domain:

| File | Covers |
|---|---|
| `connection-and-health.spec.ts` | Connection, ping, invalid token |
| `subscriptions.spec.ts` | Subscribe/unsubscribe by auction and dealer |
| `manual-bidding.spec.ts` | placeBid, minimum increment, seq |
| `concurrency-and-idempotency.spec.ts` | Simultaneous bids, replay |
| `auto-bid.spec.ts` | setMaxBid, cancelMaxBid, competition, ceiling |
| `auction-lifecycle.spec.ts` | openAuction, closeAuction, bid after closed |
| `authorization-and-security.spec.ts` | Invalid token, identity mismatch, no permission |

### Available helpers

```typescript
// Create an authenticated WebSocket client
const client = await createClient("conn-test-01", "u_bidder_1");

// Wait for a specific event
const event = await waitForMessage(client, (msg) => msg.type === "bidAccepted");

// Assert no unwanted event arrives
await expectNoMessage(client, (msg) => msg.type === "bidAccepted");

// Clear the message buffer
clearMessages(client);

// Close the connection
await closeClient(client);

// Access DynamoDB state via debug endpoints
const state = await getAuctionState();
const connection = await getConnection("conn-test-01");
const bids = await getBidLog();
```

### Conventions for new tests

- Use `describe.sequential` — tests share the same engine instance and DynamoDB
- Each suite calls `registerAuctionEngineSuiteHooks()` for reset before each test
- `connectionId` must be unique per test to avoid collisions (`conn-test-01`, `conn-test-02`, etc.)
- Always call `clearMessages(client)` before asserting events — discards setup messages

```typescript
describe.sequential("Auction Engine | My feature", () => {
  registerAuctionEngineSuiteHooks();

  test("my scenario", async () => {
    const client = await createClient("conn-test-99", "u_bidder_1");

    await subscribeAuction(client, "auc-1001");
    clearMessages(client);

    // action
    await placeBid({ client, bidAmount: 10100 });

    // assertion
    const event = await waitForMessage(client, (msg) => msg.type === "bidAccepted");
    expect(event.payload.bidAmount).toBe(10100);
  });
});
```

---

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3001` | Auction engine port |
| `HOST` | `0.0.0.0` | Binding host |
| `AWS_REGION` | `us-east-1` | Fake region for DynamoDB Local |
| `AWS_ACCESS_KEY_ID` | `local` | Fake credential |
| `AWS_SECRET_ACCESS_KEY` | `local` | Fake credential |
| `DYNAMODB_ENDPOINT` | `http://localhost:8000` | DynamoDB Local endpoint |
| `AUTH_ISSUER` | `http://localhost:3002` | Expected issuer in JWT tokens |
| `AUTH_AUDIENCE` | `auction-engine` | Expected audience in JWT tokens |
| `AUTH_JWKS_URL` | `<AUTH_ISSUER>/.well-known/jwks.json` | JWKS URL for token validation |

Inside Docker, `DYNAMODB_ENDPOINT` points to `http://dynamodb-local:8000` (container name on the Docker network). For local development outside the container, use `http://localhost:8000`.

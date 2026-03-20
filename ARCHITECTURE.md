# Architecture — Auction Engine

## Overview

The prototype follows a **serverless-inspired architecture** running locally. The engine is stateless from a process perspective — all operational state lives in DynamoDB. The WebSocket contract is compatible with a future cloud topology (API Gateway + Lambda/containers + managed DynamoDB).

```
WebSocket Client
       │
       ▼
┌─────────────────────────────────┐
│       Auction Engine (Fastify)  │
│                                 │
│   ┌─────────────────────────┐   │
│   │   WebSocket Routes      │   │
│   │   (server.websocket.    │   │
│   │    routes.ts)           │   │
│   └──────────┬──────────────┘   │
│              │                  │
│   ┌──────────▼──────────────┐   │
│   │   Services              │   │
│   │  - AuthService          │   │
│   │  - AuthorizationService │   │
│   │  - SubscriptionService  │   │
│   │  - BiddingService       │   │
│   │  - AutoBidService       │   │
│   │  - AuctionLifecycle     │   │
│   └──────────┬──────────────┘   │
│              │                  │
│   ┌──────────▼──────────────┐   │
│   │   Repositories          │   │
│   │  - AuctionState         │   │
│   │  - BidLog               │   │
│   │  - ConnectionRegistry   │   │
│   │  - AutoBidConfig        │   │
│   └──────────┬──────────────┘   │
│              │                  │
│   ┌──────────▼──────────────┐   │
│   │   InMemorySocketHub     │   │
│   │   (real-time fan-out)   │   │
│   └─────────────────────────┘   │
└───────────────┬─────────────────┘
                │
     ┌──────────┴──────────┐
     ▼                     ▼
DynamoDB Local         Auth Mock
(persistence)          (JWT + JWKS)
```

---

## Architectural decisions

### 1. DynamoDB as source-of-truth, not in-memory

The state of each auction (`AuctionStateTable`) is the single source of truth. The `InMemorySocketHub` only holds the active socket map for fan-out — it is disposable and rebuilt on reconnection via `syncSocketHubSubscriptions`.

### 2. Optimistic concurrency with `TransactWriteCommand`

Each `placeBid` uses a conditional transaction that checks `status = OPEN AND seq = :expectedSeq` before updating state. If two bids arrive simultaneously, only one succeeds — the other receives `BID_CONFLICT` and enters a retry loop (up to 5 attempts).

### 3. Idempotency by natural key

The natural key of a bid is `(auctionId, bidderId, timestamp)`. Before processing, the engine checks the `BidLogTable`. If a record already exists, it returns the original result without processing again.

### 4. Auto-bid with delay and immediate cancellation

The `AutoBidService` maintains a `resolutionVersion` per auction. When `setMaxBid` or `cancelMaxBid` is called, the version is incremented (`bumpAuctionResolutionVersion`). The loop checks the version every 100ms during the 5-second delay — if it changes, it stops immediately.

```
setMaxBid / cancelMaxBid
        │
        ▼
bumpAuctionResolutionVersion(auctionId)
        │
        ▼
Running loop detects version mismatch
        │
        ▼
Loop exits (within 100ms latency)
        │
        ▼
New loop starts with updated configuration
```

### 5. ConnectionRegistryTable with two item types

Each WebSocket connection produces two types of items in the same table:

- **META item** (`SK = META`): connection metadata (bidderId, principalId, connectedAt, lastSeenAt, TTL)
- **SUB items** (`SK = SUB#AUC#<id>` or `SK = SUB#DEALER#<id>`): one item per subscription

This allows future evolution with GSIs for fan-out by auction or dealer without redesigning the schema.

### 6. Separation between BidLog and AuctionState

The `BidLogTable` records attempts but **is not the source-of-truth for the leader**. It exists for auditing and idempotency. The `AuctionStateTable` is what defines who is leading.

---

## Components

### InMemorySocketHub (`core.ts`)

Maintains two in-memory `Map` structures:
- `auctionSubscriptionsByConnection`: `connectionId → Set<auctionId>`
- `dealerSubscriptionsByConnection`: `connectionId → Set<dealerId>`

The `broadcast({ auctionId, dealerId, payload })` method collects all `connectionId`s subscribed to either dimension and sends the payload to each open socket.

```typescript
// Fan-out to all subscribers of an auction OR its dealer
socketHub.broadcast({
  auctionId: "auc-1001",
  dealerId: "dealer-01",
  payload: wireEvent,
});
```

### AuthService (`auth.ts`)

Validates JWT via JWKS with a 10-minute cache. Verifies: `kid`, `iss`, `aud`, `exp`, `RS256` algorithm. Returns `{ ok: true, user }` or `{ ok: false, error }`.

Validation happens at two points:
1. **On WS connection** — token in query string; failure closes the socket
2. **On `placeBid`, `setMaxBid`, and `cancelMaxBid`** — token in message payload

### AuthorizationService (`auth.ts`)

Verifies whether the bidder has access to the auction. Evaluation order:

1. `user.auctionIds.includes("*")` → authorized
2. `user.auctionIds.includes(auctionId)` → authorized
3. Auction does not exist → authorized (permissive by default)
4. `user.dealerIds.includes("*")` → authorized
5. `user.dealerIds.includes(state.dealerId)` → authorized
6. Otherwise → `NOT_AUTHORIZED`

### BiddingService (`services/core.services.ts`)

`placeBid` flow:

```
1. Check BidLogTable by (auctionId, bidderId, timestamp)
   ├─ Found → idempotent replay (same result)
   └─ Not found → attempt to place bid (up to 5 retries)
       ├─ Success → return bidAccepted + leaderChanged + snapshot
       └─ BID_CONFLICT → check log again (another thread may have written)
           ├─ Found in log → idempotent replay
           └─ Not found → retry
```

### AutoBidService (`services/core.services.ts`)

`resolveAuction` guarantees **only one loop** runs per auction via `runningResolutions` (chained Promise map). The internal loop `resolveAuctionInternal`:

```
while (true) {
  check version → changed? break
  load state → CLOSED? break
  load active configs
  check version → changed? break
  pick candidate (highest ceiling, then createdAt, then bidderId)
  no candidate? break
  placeBid with minimum increment
  emit events
  check version → changed? break
  wait 5s polling version every 100ms
  version changed during wait? break
}
```

### Server Runtime Service (`services/server.runtime.service.ts`)

Orchestrates services during WebSocket message handling:

- `broadcastWireEvents` — maps internal events to the wire contract and broadcasts
- `syncSocketHubSubscriptions` — syncs the in-memory hub with DynamoDB
- `ensureAuctionSubscription` — guarantees the socket is subscribed before emitting direct events
- `getDealerIdByAuctionId` — resolves the dealerId for an auction for broadcast targeting

---

## Connection and bid flow

```
1. Client connects: ws://localhost:3001/ws?connectionId=X&token=Y
2. Engine validates token → closes socket if invalid
3. Engine registers connectionId in SocketHub and DynamoDB (META item)
4. Engine syncs subscriptions from DynamoDB to hub (handles reconnects)
5. Engine emits `connected` event

6. Client sends: { action: "subscribe", data: { auctionId: "auc-1001" } }
7. Engine persists SUB#AUC#auc-1001 in DynamoDB
8. Engine updates SocketHub with new subscription
9. Engine emits `subscribed` + `snapshot` with current state

10. Client sends: { action: "placeBid", data: { auctionId, bidAmount, timestamp, token } }
11. Engine validates token + identity + authorization
12. BiddingService attempts placeBid with conditional TransactWrite
13. Success → emits bidAccepted + leaderChanged + snapshot to all subscribers
14. AutoBidService.resolveAuction → starts auto-bid loop if candidates exist
```

---

## Future cloud evolution

| Local (prototype) | Cloud (production) |
|---|---|
| Local Fastify WebSocket | API Gateway WebSocket |
| Node.js container | Lambda or ECS Fargate |
| DynamoDB Local (in-memory) | Managed DynamoDB with TTL and GSIs |
| Local auth mock | Cognito or managed IdP |
| InMemorySocketHub (sync broadcast) | DynamoDB Streams + Lambda + SQS for async fan-out |
| Terraform Docker provider | Terraform AWS provider |

The choice of Terraform as IaC in the prototype does not contaminate the domain layer — services, repositories, and types are infrastructure-agnostic.

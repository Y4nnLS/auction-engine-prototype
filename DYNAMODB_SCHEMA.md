# DynamoDB Schema — Auction Engine

All tables use `BillingMode: PAY_PER_REQUEST` and a composite key (PK + SK). DynamoDB Local runs in-memory — all data is lost when the stack is restarted.

---

## AuctionStateTable

**Purpose:** source-of-truth for auction operational state and the final result. Controls the leader, the monotonic `seq`, and the winner.

### Keys

| Key | Attribute | Value |
|---|---|---|
| Partition Key | `pk` | `AUC#<auctionId>` |
| Sort Key | `sk` | `STATE` |

### Full schema

```typescript
type AuctionState = {
  pk: string;         // "AUC#auc-1001"
  sk: "STATE";        // fixed
  auctionId: string;
  dealerId: string;
  status: "OPEN" | "CLOSED";
  leaderBidderId: string | null;
  leaderBidAmount: number | null;
  leaderTimestamp: number | null;
  prevLeaderBidderId: string | null;
  prevLeaderBidAmount: number | null;
  prevLeaderTimestamp: number | null;
  winnerBidderId: string | null;   // set on close
  finalBid: number | null;         // set on close
  seq: number;                     // increments on every state change
  updatedAt: number;               // timestamp in ms
};
```

### Example item

```json
{
  "pk": "AUC#auc-1001",
  "sk": "STATE",
  "auctionId": "auc-1001",
  "dealerId": "dealer-01",
  "status": "OPEN",
  "leaderBidderId": "u_bidder_1",
  "leaderBidAmount": 10500,
  "leaderTimestamp": 1710000000123,
  "prevLeaderBidderId": "u_bidder_2",
  "prevLeaderBidAmount": 10400,
  "prevLeaderTimestamp": 1709999999999,
  "winnerBidderId": null,
  "finalBid": null,
  "seq": 5,
  "updatedAt": 1710000000123
}
```

### Operations

| Operation | Method | Condition |
|---|---|---|
| Read | `GetCommand` | PK + SK |
| Write (bid) | `TransactWriteCommand` | `status = OPEN AND seq = :expectedSeq` |
| Write (open/close) | `UpdateCommand` | `status = :expectedStatus AND seq = :expectedSeq` |
| Delete (debug/reset) | `DeleteCommand` | PK + SK |

---

## BidLogTable

**Purpose:** immutable log of all bid attempts. Used for auditing and idempotency. Not the source-of-truth for the leader.

### Keys

| Key | Attribute | Value |
|---|---|---|
| Partition Key | `pk` | `AUC#<auctionId>` |
| Sort Key | `sk` | `BID#TS#<timestamp>#BIDDER#<bidderId>` |

### Full schema

```typescript
type BidLogEntry = {
  pk: string;               // "AUC#auc-1001"
  sk: string;               // "BID#TS#1710000000123#BIDDER#u_bidder_1"
  auctionId: string;
  bidderId: string;
  bidAmount: number;
  timestamp: number;
  resultValid: boolean;
  resultReason: string | null;  // null when accepted
};
```

### Example items

**Accepted bid:**
```json
{
  "pk": "AUC#auc-1001",
  "sk": "BID#TS#1710000000123#BIDDER#u_bidder_1",
  "auctionId": "auc-1001",
  "bidderId": "u_bidder_1",
  "bidAmount": 10500,
  "timestamp": 1710000000123,
  "resultValid": true,
  "resultReason": null
}
```

**Rejected bid:**
```json
{
  "pk": "AUC#auc-1001",
  "sk": "BID#TS#1710000000200#BIDDER#u_bidder_2",
  "auctionId": "auc-1001",
  "bidderId": "u_bidder_2",
  "bidAmount": 10450,
  "timestamp": 1710000000200,
  "resultValid": false,
  "resultReason": "MIN_INCREMENT_NOT_REACHED"
}
```

### Operations

| Operation | Method | Notes |
|---|---|---|
| Create | `PutCommand` with `attribute_not_exists(pk) AND attribute_not_exists(sk)` | Ensures uniqueness |
| Read by natural key | `GetCommand` with full PK + SK | Used for idempotency check |
| List by auction | `QueryCommand` with `pk = :pk` | Returns all bids for an auction |
| Batch delete (debug) | `BatchWriteCommand` in chunks of 25 | — |

---

## ConnectionRegistryTable

**Purpose:** tracks active WebSocket connections and their subscriptions. Uses two item types in the same table to enable future GSI-based fan-out.

### Keys

| Key | Attribute | Value |
|---|---|---|
| Partition Key | `pk` | `CONN#<connectionId>` |
| Sort Key | `sk` | `META`, `SUB#AUC#<id>`, or `SUB#DEALER#<id>` |

### Type 1 — META item (`sk = "META"`)

Connection metadata.

```typescript
type ConnectionRegistryItem = {
  pk: string;          // "CONN#conn-abc-123"
  sk: "META";
  connectionId: string;
  bidderId: string;
  principalId: string;
  connectedAt: number;
  lastSeenAt: number;
  ttl: number;         // Unix timestamp — 1 hour after connection
};
```

**Example:**
```json
{
  "pk": "CONN#conn-abc-123",
  "sk": "META",
  "connectionId": "conn-abc-123",
  "bidderId": "u_bidder_1",
  "principalId": "u_bidder_1",
  "connectedAt": 1710000000000,
  "lastSeenAt": 1710000005000,
  "ttl": 1710003600
}
```

### Type 2 — Auction subscription item (`sk = "SUB#AUC#<auctionId>"`)

```typescript
type ConnectionSubscriptionItem = {
  pk: string;          // "CONN#conn-abc-123"
  sk: string;          // "SUB#AUC#auc-1001"
  connectionId: string;
  principalId: string;
  ttl: number;
};
```

**Example:**
```json
{
  "pk": "CONN#conn-abc-123",
  "sk": "SUB#AUC#auc-1001",
  "connectionId": "conn-abc-123",
  "principalId": "u_bidder_1",
  "ttl": 1710003600
}
```

### Type 3 — Dealer subscription item (`sk = "SUB#DEALER#<dealerId>"`)

```json
{
  "pk": "CONN#conn-abc-123",
  "sk": "SUB#DEALER#dealer-01",
  "connectionId": "conn-abc-123",
  "principalId": "u_bidder_1",
  "ttl": 1710003600
}
```

### All items for a connection subscribed to 2 auctions and 1 dealer

```
pk                    | sk
----------------------|---------------------------
CONN#conn-abc-123     | META
CONN#conn-abc-123     | SUB#AUC#auc-1001
CONN#conn-abc-123     | SUB#AUC#auc-1002
CONN#conn-abc-123     | SUB#DEALER#dealer-01
```

### Operations

| Operation | Method | Description |
|---|---|---|
| Save META | `PutCommand` | Upsert connection metadata |
| Read META | `GetCommand` with `sk = "META"` | Load connection data |
| Add subscription | `PutCommand` with specific SK | One item per subscription |
| Remove subscription | `DeleteCommand` with specific SK | Deletes the subscription item |
| List auctions | `QueryCommand` with `begins_with(sk, "SUB#AUC#")` | Returns all subscribed auctionIds |
| List dealers | `QueryCommand` with `begins_with(sk, "SUB#DEALER#")` | Returns all subscribed dealerIds |
| Delete connection | `BatchWriteCommand` after querying all items | Removes META + all SUB items |

---

## AutoBidConfigTable

**Purpose:** auto-bid maximum ceiling configuration per bidder and auction.

### Keys

| Key | Attribute | Value |
|---|---|---|
| Partition Key | `pk` | `AUC#<auctionId>` |
| Sort Key | `sk` | `BIDDER#<bidderId>` |

### Full schema

```typescript
type AutoBidConfigItem = {
  pk: string;          // "AUC#auc-1001"
  sk: string;          // "BIDDER#u_bidder_1"
  auctionId: string;
  bidderId: string;
  maxBidAmount: number;
  isActive: boolean;   // false when cancelled
  createdAt: number;
  updatedAt: number;
};
```

### Example — active configuration

```json
{
  "pk": "AUC#auc-1001",
  "sk": "BIDDER#u_bidder_1",
  "auctionId": "auc-1001",
  "bidderId": "u_bidder_1",
  "maxBidAmount": 15000,
  "isActive": true,
  "createdAt": 1710000000000,
  "updatedAt": 1710000001000
}
```

### Example — after cancellation

```json
{
  "pk": "AUC#auc-1001",
  "sk": "BIDDER#u_bidder_1",
  "auctionId": "auc-1001",
  "bidderId": "u_bidder_1",
  "maxBidAmount": 15000,
  "isActive": false,
  "createdAt": 1710000000000,
  "updatedAt": 1710000005000
}
```

> The item is not deleted on cancellation — only `isActive` is set to `false` and `updatedAt` is updated. This preserves history and the original `createdAt` for auto-bid tiebreaking.

### Operations

| Operation | Method | Description |
|---|---|---|
| Create / update ceiling | `PutCommand` | Upsert preserving original `createdAt` |
| Cancel ceiling | `PutCommand` with `isActive: false` | Does not delete |
| Read by bidder | `GetCommand` with PK + SK | — |
| List by auction | `QueryCommand` with `pk = :pk` | All bidders in an auction |
| List active | `QueryCommand` + in-memory filter on `isActive = true` | Auto-bid candidates |
| Batch delete (debug) | `BatchWriteCommand` in chunks of 25 | — |

---

## Key prefix conventions

| Prefix | Entity |
|---|---|
| `AUC#` | Auction — used in AuctionStateTable, BidLogTable, and AutoBidConfigTable |
| `CONN#` | WebSocket connection — used in ConnectionRegistryTable |
| `BID#TS#...#BIDDER#...` | BidLog sort key — compound key with timestamp and bidderId |
| `STATE` | Fixed sort key for the auction state item |
| `META` | Fixed sort key for the connection metadata item |
| `SUB#AUC#` | Auction subscription prefix in ConnectionRegistryTable |
| `SUB#DEALER#` | Dealer subscription prefix in ConnectionRegistryTable |
| `BIDDER#` | Auto-bid configuration sort key |

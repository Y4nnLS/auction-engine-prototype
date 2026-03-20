# WebSocket Contract — Auction Engine

## Connection

```
ws://localhost:3001/ws?connectionId=<id>&token=<jwt>
```

| Parameter | Required | Description |
|---|---|---|
| `connectionId` | Yes | Unique connection identifier. Defined by the client. |
| `token` | Yes | JWT Bearer token. The `Bearer ` prefix is optional. |

If the token is invalid, the engine sends an `error` event and closes the socket with code `1008`.

---

## Standard event envelope (server → client)

Every event emitted by the engine follows the same envelope:

```json
{
  "type": "bidAccepted",
  "version": 1,
  "occurredAt": 1710000000200,
  "auctionId": "auc-1001",
  "dealerId": "dealer-01",
  "seq": 43,
  "payload": { }
}
```

| Field | Type | Description |
|---|---|---|
| `type` | string | Event type |
| `version` | number | Wire contract version (currently `1`) |
| `occurredAt` | number | Unix timestamp in ms when the event was emitted |
| `auctionId` | string \| null | Related auction ID, when applicable |
| `dealerId` | string \| null | Related dealer ID, when applicable |
| `seq` | number \| null | Auction state version at the time of the event |
| `payload` | object | Event-specific data |

---

## Client commands

### `subscribe`

Subscribes the connection to one or more auctions and/or dealers. Supports both singular and plural forms.

```json
{ "action": "subscribe", "data": { "auctionId": "auc-1001" } }
{ "action": "subscribe", "data": { "auctionIds": ["auc-1001", "auc-1002"] } }
{ "action": "subscribe", "data": { "dealerId": "dealer-01" } }
{ "action": "subscribe", "data": { "dealerIds": ["dealer-01", "dealer-02"] } }
{ "action": "subscribe", "data": { "auctionIds": ["auc-1001"], "dealerIds": ["dealer-01"] } }
```

**Response:** `subscribed` event followed by one `snapshot` per subscribed `auctionId`.
Subscribing by `dealerId` returns `subscribed` but **does not** send automatic snapshots.

---

### `unsubscribe`

Removes the connection's subscription from one or more auctions and/or dealers.

```json
{ "action": "unsubscribe", "data": { "auctionId": "auc-1001" } }
{ "action": "unsubscribe", "data": { "auctionIds": ["auc-1001", "auc-1002"] } }
{ "action": "unsubscribe", "data": { "dealerId": "dealer-01" } }
{ "action": "unsubscribe", "data": { "dealerIds": ["dealer-01", "dealer-02"] } }
```

**Response:** `unsubscribed` event. The connection stops receiving events from the cancelled scope immediately.

---

### `placeBid`

Submits a manual bid. The token is validated on every bid.

```json
{
  "action": "placeBid",
  "data": {
    "auctionId": "auc-1001",
    "bidAmount": 10500,
    "timestamp": 1710000000123,
    "token": "Bearer eyJ..."
  }
}
```

| Field | Type | Description |
|---|---|---|
| `auctionId` | string | Target auction ID |
| `bidAmount` | number | Bid value (must be at least `leaderBidAmount + 100`) |
| `timestamp` | number | Client-side timestamp in ms. Used as idempotency key — resending with the same timestamp is treated as a replay. |
| `token` | string | Bidder's JWT |

**Response (accepted):** `bidAccepted` + `leaderChanged` + `snapshot` emitted to all auction subscribers.
**Response (rejected):** `bidRejected` sent only to the sender.

---

### `setMaxBid`

Configures or updates the auto-bid maximum ceiling for the bidder in the auction.

```json
{
  "action": "setMaxBid",
  "data": {
    "auctionId": "auc-1001",
    "maxBidAmount": 15000,
    "timestamp": 1710000000999,
    "token": "Bearer eyJ..."
  }
}
```

**Response:** `maxBidConfigured` event emitted to all subscribers. The engine starts or restarts the auto-bid loop immediately.

**Possible errors:** `TOKEN_INVALID`, `NOT_AUTHORIZED`, `AUCTION_NOT_FOUND`, 
`AUCTION_CLOSED`, `INVALID_MAX_BID_AMOUNT` (maxBidAmount zero or negative).

---

### `cancelMaxBid`

Cancels the auto-bid maximum ceiling for the bidder in the auction.

```json
{
  "action": "cancelMaxBid",
  "data": {
    "auctionId": "auc-1001",
    "timestamp": 1710000001999,
    "token": "Bearer eyJ..."
  }
}
```

> If no active ceiling exists for the bidder, `maxBidCanceled` is still emitted 
> and any running loop is stopped. The operation is always successful if the 
> auction exists.

**Response:** `maxBidCanceled` event emitted to all subscribers. Any running auto-bid loop is stopped within 100ms.

---

### `openAuction`

Opens or reopens an auction. No token required.

```json
{
  "action": "openAuction",
  "data": {
    "auctionId": "auc-1001",
    "dealerId": "dealer-01"
  }
}
```
> `dealerId` is optional. When omitted, the engine defaults to `"dealer-01"`.

**Response:** `snapshot` with `status: "OPEN"` emitted to all subscribers.

---

### `closeAuction`

Closes the auction and records the winner. No token required.

```json
{
  "action": "closeAuction",
  "data": {
    "auctionId": "auc-1001"
  }
}
```

**Response:** `auctionClosed` + `snapshot` with `status: "CLOSED"` emitted to all subscribers.

---

### `ping`

Checks latency and keeps the connection alive.

```json
{ "action": "ping" }
```

**Response:** `pong` event sent only to the sender.

---

## Server events

### `connected`

Emitted immediately after successful authentication.

```json
{
  "type": "connected",
  "version": 1,
  "occurredAt": 1710000000000,
  "auctionId": null,
  "dealerId": null,
  "seq": null,
  "payload": {
    "connectionId": "conn-abc-123",
    "bidderId": "u_bidder_1",
    "message": "Auction Engine WS connected"
  }
}
```

---

### `subscribed`

```json
{
  "type": "subscribed",
  "version": 1,
  "occurredAt": 1710000000100,
  "auctionId": "auc-1001",
  "dealerId": null,
  "seq": null,
  "payload": {
    "auctionIds": ["auc-1001"],
    "dealerIds": []
  }
}
```

---

### `unsubscribed`

```json
{
  "type": "unsubscribed",
  "version": 1,
  "occurredAt": 1710000000200,
  "auctionId": "auc-1001",
  "dealerId": null,
  "seq": null,
  "payload": {
    "auctionIds": ["auc-1001"],
    "dealerIds": []
  }
}
```

---

### `snapshot`

Sent after subscribing by `auctionId`, after reconnection, and after any state change.

```json
{
  "type": "snapshot",
  "version": 1,
  "occurredAt": 1710000000500,
  "auctionId": "auc-1001",
  "dealerId": "dealer-01",
  "seq": 5,
  "payload": {
    "status": "OPEN",
    "leader": {
      "bidderId": "u_bidder_1",
      "bidAmount": 10500,
      "timestamp": 1710000000123
    },
    "auction": {
      "auctionId": "auc-1001",
      "dealerId": "dealer-01",
      "status": "OPEN",
      "leaderBidderId": "u_bidder_1",
      "leaderBidAmount": 10500,
      "leaderTimestamp": 1710000000123,
      "prevLeaderBidderId": null,
      "prevLeaderBidAmount": null,
      "prevLeaderTimestamp": null,
      "winnerBidderId": null,
      "finalBid": null,
      "seq": 5,
      "updatedAt": 1710000000123
    }
  }
}
```

---

### `pong`

```json
{
  "type": "pong",
  "version": 1,
  "occurredAt": 1710000001000,
  "auctionId": null,
  "dealerId": null,
  "seq": null,
  "payload": {
    "timestamp": 1710000001000
  }
}
```

---

### `bidAccepted`

Emitted to all auction subscribers (by auction or by dealer).

```json
{
  "type": "bidAccepted",
  "version": 1,
  "occurredAt": 1710000000200,
  "auctionId": "auc-1001",
  "dealerId": "dealer-01",
  "seq": 6,
  "payload": {
    "bidderId": "u_bidder_1",
    "bidAmount": 10500,
    "timestamp": 1710000000123,
    "source": "MANUAL"
  }
}
```

`source` can be `"MANUAL"` (client bid) or `"AUTO_BID"` (engine-generated).

---

### `bidRejected`

Emitted only to the socket that sent the rejected bid.

```json
{
  "type": "bidRejected",
  "version": 1,
  "occurredAt": 1710000000200,
  "auctionId": "auc-1001",
  "dealerId": "dealer-01",
  "seq": 5,
  "payload": {
    "bidderId": "u_bidder_1",
    "bidAmount": 10200,
    "timestamp": 1710000000123,
    "reason": "MIN_INCREMENT_NOT_REACHED"
  }
}
```

**Rejection reasons:**

| Reason | Description |
|---|---|
| `TOKEN_INVALID` | JWT missing, malformed, expired, or with invalid signature |
| `NOT_AUTHORIZED` | Identity mismatch or no permission for the auction |
| `AUCTION_NOT_FOUND` | Auction does not exist |
| `AUCTION_CLOSED` | Auction is closed |
| `INVALID_BID_AMOUNT` | Invalid value (zero, negative, or non-numeric) |
| `MIN_INCREMENT_NOT_REACHED` | Value is less than `leaderBidAmount + 100` |
| `INTERNAL_ERROR` | Unexpected internal error |

---

### `leaderChanged`

Emitted to all subscribers whenever the leader changes.

```json
{
  "type": "leaderChanged",
  "version": 1,
  "occurredAt": 1710000000201,
  "auctionId": "auc-1001",
  "dealerId": "dealer-01",
  "seq": 6,
  "payload": {
    "leader": {
      "bidderId": "u_bidder_1",
      "bidAmount": 10500,
      "timestamp": 1710000000123
    },
    "previousLeader": {
      "bidderId": "u_bidder_2",
      "bidAmount": 10400,
      "timestamp": 1709999999999
    },
    "source": "MANUAL"
  }
}
```

`previousLeader` fields may be `null` when there was no previous leader.

---

### `maxBidConfigured`

```json
{
  "type": "maxBidConfigured",
  "version": 1,
  "occurredAt": 1710000001000,
  "auctionId": "auc-1001",
  "dealerId": "dealer-01",
  "seq": null,
  "payload": {
    "bidderId": "u_bidder_1",
    "maxBidAmount": 15000,
    "updatedAt": 1710000001000
  }
}
```

---

### `maxBidCanceled`

```json
{
  "type": "maxBidCanceled",
  "version": 1,
  "occurredAt": 1710000002000,
  "auctionId": "auc-1001",
  "dealerId": "dealer-01",
  "seq": null,
  "payload": {
    "bidderId": "u_bidder_1",
    "updatedAt": 1710000002000
  }
}
```

---

### `auctionClosed`

```json
{
  "type": "auctionClosed",
  "version": 1,
  "occurredAt": 1710000300000,
  "auctionId": "auc-1001",
  "dealerId": "dealer-01",
  "seq": 80,
  "payload": {
    "winner": {
      "bidderId": "u_bidder_1",
      "finalBid": 10500,
      "timestamp": 1710000000123
    }
  }
}
```

---

### `error`

Can be sent at any time. Does not follow the standard envelope.

```json
{
  "type": "error",
  "code": "TOKEN_INVALID",
  "message": "JWT validation failed."
}
```

**Error codes:**

| Code | Context |
|---|---|
| `TOKEN_INVALID` | JWT validation failure |
| `NOT_AUTHORIZED` | Permission denied |
| `MISSING_CONNECTION_CONTEXT` | `connectionId` or `token` missing on connection |
| `INVALID_MESSAGE` | WebSocket message is not valid JSON |
| `INVALID_SUBSCRIPTION_SCOPE` | Subscribe/unsubscribe with no IDs provided |
| `CONNECTION_NOT_FOUND` | Unsubscribe on an unregistered connection |
| `UNSUPPORTED_ACTION` | Unknown action |
| `INTERNAL_ERROR` | Unexpected internal error |

---

## Business rules

### Minimum increment

```
bidAmount >= leaderBidAmount + 100
```

When the auction has no leader yet, any positive value is accepted.

### Idempotency

The triple `(auctionId, bidderId, timestamp)` uniquely identifies a bid attempt. Resending the same message with the same timestamp returns the same result without reprocessing.

### Auto-bid

- The engine always tries the **minimum possible bid**: `leaderBidAmount + 100`
- Never exceeds `maxBidAmount`
- **5-second delay** between consecutive automatic bids
- `cancelMaxBid` stops the loop within **100ms**
- On ceiling tie: the bidder with the oldest `createdAt` wins; on `createdAt` tie, the lexicographically smaller `bidderId` wins

### Reconnection

To recover state after disconnection:

```json
{ "action": "subscribe", "data": { "auctionId": "auc-1001" } }
```

The engine responds with `subscribed` + `snapshot` containing the current state (including leader, seq, and status).

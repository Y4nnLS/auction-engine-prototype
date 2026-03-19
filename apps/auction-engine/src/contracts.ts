import type { WebSocket } from "ws";

import {
  buildBaseEnvelope,
  normalizeSource,
  parseCancelMaxBidCommand,
  parseCloseAuctionCommand,
  parseOpenAuctionCommand,
  parsePlaceBidCommand,
  parseSetMaxBidCommand,
  parseSubscriptionCommand,
} from "./utils/contracts.utils.js";
import type {
  ClientCommandEnvelope,
  WireAuctionClosedEvent,
  WireBidAcceptedEvent,
  WireBidRejectedEvent,
  WireConnectedEvent,
  WireLeaderChangedEvent,
  WireMaxBidCanceledEvent,
  WireMaxBidConfiguredEvent,
  WirePongEvent,
  WireServerEvent,
  WireSnapshotEvent,
  WireSubscribedEvent,
  WireUnsubscribedEvent,
} from "./types/contracts.types.js";

import type {
  AuctionClosedEvent,
  AuctionState,
  BidAcceptedEvent,
  BidRejectedEvent,
  ConnectedEvent,
  LeaderChangedEvent,
  MaxBidCanceledEvent,
  MaxBidConfiguredEvent,
  PongEvent,
  ServerEvent,
  SnapshotEvent,
  SubscribedEvent,
  UnsubscribedEvent,
} from "./types/core.types.js";

// #region Client command parsing

/**
 * Parses a raw client WebSocket message into a known command envelope.
 *
 * Returns null when:
 * - the message is not valid JSON
 * - the payload shape is invalid
 * - the action is unsupported
 */
export function parseClientCommand(rawMessage: string): ClientCommandEnvelope | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(rawMessage);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }

  const action = (parsed as { action?: unknown }).action;

  switch (action) {
    case "ping":
      return { action: "ping" };
    case "subscribe":
      return parseSubscriptionCommand("subscribe", parsed);
    case "unsubscribe":
      return parseSubscriptionCommand("unsubscribe", parsed);
    case "placeBid":
      return parsePlaceBidCommand(parsed);
    case "setMaxBid":
      return parseSetMaxBidCommand(parsed);
    case "cancelMaxBid":
      return parseCancelMaxBidCommand(parsed);
    case "closeAuction":
      return parseCloseAuctionCommand(parsed);
    case "openAuction":
      return parseOpenAuctionCommand(parsed);
    default:
      return null;
  }
}

// #endregion

// #region Wire event builders

/**
 * Builds the public `connected` wire event.
 */
export function buildConnectedEvent(params: ConnectedEvent): WireConnectedEvent {
  return buildBaseEnvelope({
    type: "connected",
    auctionId: null,
    dealerId: null,
    seq: null,
    payload: {
      connectionId: params.connectionId,
      bidderId: params.bidderId,
      message: params.message,
    },
  });
}

/**
 * Builds the public `subscribed` wire event.
 */
export function buildSubscribedEvent(params: SubscribedEvent): WireSubscribedEvent {
  
  return buildBaseEnvelope({
    type: "subscribed",
    auctionId: params.auctionIds[0] ?? null,
    dealerId: params.dealerIds[0] ?? null,
    seq: null,
    payload: {
      auctionIds: params.auctionIds,
      dealerIds: params.dealerIds,
    },
  });
}

/**
 * Builds the public `unsubscribed` wire event.
 */
export function buildUnsubscribedEvent(params: UnsubscribedEvent): WireUnsubscribedEvent {
  return buildBaseEnvelope({
    type: "unsubscribed",
    auctionId: params.auctionIds[0] ?? null,
    dealerId: params.dealerIds[0] ?? null,
    seq: null,
    payload: {
      auctionIds: params.auctionIds,
      dealerIds: params.dealerIds,
    },
  });
}

/**
 * Builds the public `pong` wire event.
 */
export function buildPongEvent(params: PongEvent): WirePongEvent {
  return buildBaseEnvelope({
    type: "pong",
    auctionId: null,
    dealerId: null,
    seq: null,
    occurredAt: params.timestamp,
    payload: {
      timestamp: params.timestamp,
    },
  });
}

/**
 * Builds the public `snapshot` wire event.
 *
 * This includes both the raw auction snapshot and a normalized leader view.
 */
export function buildSnapshotEvent(snapshot: SnapshotEvent): WireSnapshotEvent {
  const auction = snapshot.auction;

  return buildBaseEnvelope({
    type: "snapshot",
    auctionId: snapshot.auctionId,
    dealerId: auction?.dealerId ?? null,
    seq: auction?.seq ?? null,
    occurredAt: auction?.updatedAt ?? Date.now(),
    payload: {
      status: auction?.status ?? null,
      leader: auction
        ? {
            bidderId: auction.leaderBidderId,
            bidAmount: auction.leaderBidAmount,
            timestamp: auction.leaderTimestamp,
          }
        : null,
      auction,
    },
  });
}

/**
 * Builds the public `bidAccepted` wire event.
 */
export function buildBidAcceptedEvent(
  event: BidAcceptedEvent,
  dealerId: string | null,
): WireBidAcceptedEvent {
  return buildBaseEnvelope({
    type: "bidAccepted",
    auctionId: event.auctionId,
    dealerId,
    seq: event.seq,
    occurredAt: Date.now(),
    payload: {
      bidderId: event.bidderId,
      bidAmount: event.bidAmount,
      timestamp: event.timestamp,
      source: normalizeSource(event.source),
    },
  });
}

/**
 * Builds the public `bidRejected` wire event.
 */
export function buildBidRejectedEvent(params: {
  event: BidRejectedEvent;
  dealerId: string | null;
  seq: number | null;
}): WireBidRejectedEvent {
  const { event, dealerId, seq } = params;

  return buildBaseEnvelope({
    type: "bidRejected",
    auctionId: event.auctionId,
    dealerId,
    seq,
    occurredAt: Date.now(),
    payload: {
      bidderId: event.bidderId,
      bidAmount: event.bidAmount,
      timestamp: event.timestamp,
      reason: event.reason,
    },
  });
}

/**
 * Builds the public `leaderChanged` wire event.
 */
export function buildLeaderChangedEvent(
  event: LeaderChangedEvent,
  dealerId: string | null,
): WireLeaderChangedEvent {
  return buildBaseEnvelope({
    type: "leaderChanged",
    auctionId: event.auctionId,
    dealerId,
    seq: event.seq,
    occurredAt: Date.now(),
    payload: {
      leader: {
        bidderId: event.leaderBidderId,
        bidAmount: event.leaderBidAmount,
        timestamp: event.leaderTimestamp,
      },
      previousLeader: {
        bidderId: event.previousLeaderBidderId,
        bidAmount: event.previousLeaderBidAmount,
        timestamp: event.previousLeaderTimestamp,
      },
      source: normalizeSource(event.source),
    },
  });
}

/**
 * Builds the public `maxBidConfigured` wire event.
 */
export function buildMaxBidConfiguredEvent(params: {
  event: MaxBidConfiguredEvent;
  dealerId: string | null;
  seq: number | null;
}): WireMaxBidConfiguredEvent {
  const { event, dealerId, seq } = params;

  return buildBaseEnvelope({
    type: "maxBidConfigured",
    auctionId: event.auctionId,
    dealerId,
    seq,
    occurredAt: event.updatedAt,
    payload: {
      bidderId: event.bidderId,
      maxBidAmount: event.maxBidAmount,
      updatedAt: event.updatedAt,
    },
  });
}

/**
 * Builds the public `maxBidCanceled` wire event.
 */
export function buildMaxBidCanceledEvent(params: {
  event: MaxBidCanceledEvent;
  dealerId: string | null;
  seq: number | null;
}): WireMaxBidCanceledEvent {
  const { event, dealerId, seq } = params;

  return buildBaseEnvelope({
    type: "maxBidCanceled",
    auctionId: event.auctionId,
    dealerId,
    seq,
    occurredAt: event.updatedAt,
    payload: {
      bidderId: event.bidderId,
      updatedAt: event.updatedAt,
    },
  });
}

/**
 * Builds the public `auctionClosed` wire event using the latest snapshot.
 */
export function buildAuctionClosedEvent(params: {
  event: AuctionClosedEvent;
  snapshot: SnapshotEvent;
}): WireAuctionClosedEvent {
  const { event, snapshot } = params;

  return buildBaseEnvelope({
    type: "auctionClosed",
    auctionId: event.auctionId,
    dealerId: snapshot.auction?.dealerId ?? null,
    seq: event.seq,
    occurredAt: event.closedAt,
    payload: {
      winner: {
        bidderId: event.winnerBidderId,
        finalBid: event.finalBid,
        timestamp: snapshot.auction?.leaderTimestamp ?? null,
      },
    },
  });
}

// #endregion

// #region Internal-to-wire mapping

/**
 * Maps an internal engine event into the public wire-contract event shape.
 *
 * This is the translation boundary between the internal auction engine
 * event model and the WebSocket contract consumed by clients.
 */
export function mapInternalEventToWireEvent(params: {
  event: ServerEvent;
  dealerId?: string | null;
  state?: AuctionState | null;
}): WireServerEvent {
  const { event, dealerId, state } = params;

  if (event.type === "error") {
    return event;
  }

  if (event.type === "connected") {
    return buildConnectedEvent(event);
  }

  if (event.type === "subscribed") {
    return buildSubscribedEvent(event);
  }

  if (event.type === "unsubscribed") {
    return buildUnsubscribedEvent(event);
  }

  if (event.type === "pong") {
    return buildPongEvent(event);
  }

  if (event.type === "snapshot") {
    return buildSnapshotEvent(event);
  }

  if (event.type === "bidAccepted") {
    return buildBidAcceptedEvent(event, dealerId ?? state?.dealerId ?? null);
  }

  if (event.type === "bidRejected") {
    return buildBidRejectedEvent({
      event,
      dealerId: dealerId ?? state?.dealerId ?? null,
      seq: state?.seq ?? null,
    });
  }

  if (event.type === "leaderChanged") {
    return buildLeaderChangedEvent(event, dealerId ?? state?.dealerId ?? null);
  }

  if (event.type === "maxBidConfigured") {
    return buildMaxBidConfiguredEvent({
      event,
      dealerId: dealerId ?? state?.dealerId ?? null,
      seq: state?.seq ?? null,
    });
  }

  if (event.type === "maxBidCanceled") {
    return buildMaxBidCanceledEvent({
      event,
      dealerId: dealerId ?? state?.dealerId ?? null,
      seq: state?.seq ?? null,
    });
  }

  if (event.type === "auctionClosed") {
    return buildBaseEnvelope({
      type: "auctionClosed",
      auctionId: event.auctionId,
      dealerId: dealerId ?? state?.dealerId ?? null,
      seq: event.seq,
      occurredAt: event.closedAt,
      payload: {
        winner: {
          bidderId: event.winnerBidderId,
          finalBid: event.finalBid,
          timestamp: state?.leaderTimestamp ?? null,
        },
      },
    });
  }

  return {
    type: "error",
    code: "UNSUPPORTED_WIRE_EVENT",
    message: `Event ${event.type} is not part of the public wire contract.`,
  };
}

// #endregion

// #region Transport helpers

/**
 * Sends a wire event through the provided WebSocket connection.
 */
export function sendWireJson(socket: WebSocket, payload: WireServerEvent): void {
  socket.send(JSON.stringify(payload));
}

// #endregion
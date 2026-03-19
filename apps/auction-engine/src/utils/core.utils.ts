import type { RawData, WebSocket } from "ws";

import type { SubscriptionScope } from "../types/core.types.js";
import { normalizeStringArray } from "./utils.js";

// #region Key builders

/**
 * Builds the partition key used to store the current auction state.
 */
export function buildAuctionStatePk(auctionId: string): string {
  return `AUC#${auctionId}`;
}

export const AUCTION_STATE_SK = "STATE" as const;
/**
 * Builds the partition key used to store bid log entries for an auction.
 */
export function buildBidLogPk(auctionId: string): string {
  return `AUC#${auctionId}`;
}

/**
 * Builds the sort key used for a bid log entry.
 */
export function buildBidLogSk(timestamp: number, bidderId: string): string {
  return `BID#TS#${timestamp}#BIDDER#${bidderId}`;
}

/**
 * Builds the partition key used for a WebSocket connection registry item.
 */
export function buildConnectionPk(connectionId: string): string {
  return `CONN#${connectionId}`;
}

export const CONNECTION_META_SK = "META" as const;

export function buildAuctionSubscriptionSk(auctionId: string): string {
  return `SUB#AUC#${auctionId}`;
}

export function buildDealerSubscriptionSk(dealerId: string): string {
  return `SUB#DEALER#${dealerId}`;
}

/**
 * Builds the partition key used for auto-bid configurations of an auction.
 */
export function buildAutoBidConfigPk(auctionId: string): string {
  return `AUC#${auctionId}`;
}

/**
 * Builds the sort key used for an auto-bid configuration.
 */
export function buildAutoBidConfigSk(bidderId: string): string {
  return `BIDDER#${bidderId}`;
}

// #endregion

// #region Generic runtime helpers

/**
 * Normalizes a subscription payload that may contain singular or plural
 * auction/dealer identifiers.
 *
 * Returns null when no valid identifiers are present.
 */
export function normalizeSubscriptionScope(data: {
  auctionId?: unknown;
  auctionIds?: unknown;
  dealerId?: unknown;
  dealerIds?: unknown;
}): SubscriptionScope | null {
  const auctionIds = normalizeStringArray([
    ...(typeof data.auctionId === "string" ? [data.auctionId] : []),
    ...normalizeStringArray(data.auctionIds),
  ]);

  const dealerIds = normalizeStringArray([
    ...(typeof data.dealerId === "string" ? [data.dealerId] : []),
    ...normalizeStringArray(data.dealerIds),
  ]);

  if (!auctionIds.length && !dealerIds.length) {
    return null;
  }

  return {
    auctionIds,
    dealerIds,
  };
}

/**
 * Converts ws RawData into a UTF-8 string.
 */
export function rawDataToString(raw: RawData): string {
  if (typeof raw === "string") {
    return raw;
  }

  if (Buffer.isBuffer(raw)) {
    return raw.toString("utf-8");
  }

  if (Array.isArray(raw)) {
    return Buffer.concat(raw).toString("utf-8");
  }

  return Buffer.from(raw).toString("utf-8");
}

/**
 * Sends a JSON payload through the given WebSocket.
 */
export function sendJson(socket: WebSocket, payload: unknown): void {
  socket.send(JSON.stringify(payload));
}

// #endregion
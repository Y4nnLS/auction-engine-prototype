import type {
  CancelMaxBidCommandEnvelope,
  CloseAuctionCommandEnvelope,
  OpenAuctionCommandEnvelope,
  PlaceBidCommandEnvelope,
  SetMaxBidCommandEnvelope,
  SubscribeCommandEnvelope,
  UnsubscribeCommandEnvelope,
  WireBaseEvent,
  WireEventSource,
} from "../types/contracts.types.js";
import { isObject, normalizeStringArray } from "./utils.js";

// #region Constants

/**
 * Current public wire contract version exposed by the WebSocket API.
 */
export const WIRE_VERSION = 1 as const;

// #endregion

// #region Generic contract helpers

type ContractData = Record<string, unknown>;

/**
 * Returns the `data` object from a parsed client command when it exists
 * and is a valid non-null object.
 */
function getObjectData(parsed: unknown): ContractData | null {
  if (!isObject(parsed)) {
    return null;
  }

  const { data } = parsed;

  return isObject(data) ? data : null;
}

/**
 * Reads a required string field from an object.
 *
 * Returns null when the field is missing, not a string or empty after trim.
 */
function getRequiredString(data: ContractData, key: string): string | null {
  const value = data[key];

  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  return value;
}

/**
 * Reads an optional string field from an object.
 *
 * Returns:
 * - undefined when absent
 * - the original string when valid
 * - null when present but invalid
 */
function getOptionalString(data: ContractData, key: string): string | undefined | null {
  const value = data[key];

  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  return value;
}

/**
 * Reads a required finite numeric field from an object.
 *
 * Returns null when the field is missing or invalid.
 */
function getRequiredFiniteNumber(data: ContractData, key: string): number | null {
  const value = data[key];

  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }

  return value;
}

// #endregion

// #region Client command parsing helpers

/**
 * Parses a subscribe/unsubscribe payload supporting both singular and plural keys.
 */
export function parseSubscriptionCommand(
  action: "subscribe" | "unsubscribe",
  parsed: unknown,
): SubscribeCommandEnvelope | UnsubscribeCommandEnvelope | null {
  const data = getObjectData(parsed);

  if (!data) {
    return null;
  }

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
    action,
    data: {
      auctionId: auctionIds[0],
      auctionIds,
      dealerId: dealerIds[0],
      dealerIds,
    },
  };
}

/**
 * Parses a valid `placeBid` command payload.
 */
export function parsePlaceBidCommand(parsed: unknown): PlaceBidCommandEnvelope | null {
  const data = getObjectData(parsed);

  if (!data) {
    return null;
  }

  const auctionId = getRequiredString(data, "auctionId");
  const bidAmount = getRequiredFiniteNumber(data, "bidAmount");
  const timestamp = getRequiredFiniteNumber(data, "timestamp");

  if (!auctionId || bidAmount === null || timestamp === null) {
    return null;
  }

  const token = getOptionalString(data, "token");

  if (token === null) {
    return null;
  }

  return {
    action: "placeBid",
    data: {
      auctionId,
      bidAmount,
      timestamp,
      token,
    },
  };
}

/**
 * Parses a valid `setMaxBid` command payload.
 */
export function parseSetMaxBidCommand(parsed: unknown): SetMaxBidCommandEnvelope | null {
  const data = getObjectData(parsed);

  if (!data) {
    return null;
  }

  const auctionId = getRequiredString(data, "auctionId");
  const maxBidAmount = getRequiredFiniteNumber(data, "maxBidAmount");
  const timestamp = getRequiredFiniteNumber(data, "timestamp");

  if (!auctionId || maxBidAmount === null || timestamp === null) {
    return null;
  }

  const token = getOptionalString(data, "token");

  if (token === null) {
    return null;
  }

  return {
    action: "setMaxBid",
    data: {
      auctionId,
      maxBidAmount,
      timestamp,
      token,
    },
  };
}

/**
 * Parses a valid `cancelMaxBid` command payload.
 */
export function parseCancelMaxBidCommand(parsed: unknown): CancelMaxBidCommandEnvelope | null {
  const data = getObjectData(parsed);

  if (!data) {
    return null;
  }

  const auctionId = getRequiredString(data, "auctionId");
  const timestamp = getRequiredFiniteNumber(data, "timestamp");

  if (!auctionId || timestamp === null) {
    return null;
  }

  const token = getOptionalString(data, "token");

  if (token === null) {
    return null;
  }

  return {
    action: "cancelMaxBid",
    data: {
      auctionId,
      timestamp,
      token,
    },
  };
}

/**
 * Parses a valid `closeAuction` command payload.
 */
export function parseCloseAuctionCommand(parsed: unknown): CloseAuctionCommandEnvelope | null {
  const data = getObjectData(parsed);

  if (!data) {
    return null;
  }

  const auctionId = getRequiredString(data, "auctionId");

  if (!auctionId) {
    return null;
  }

  return {
    action: "closeAuction",
    data: {
      auctionId,
    },
  };
}

/**
 * Parses a valid `openAuction` command payload.
 */
export function parseOpenAuctionCommand(parsed: unknown): OpenAuctionCommandEnvelope | null {
  const data = getObjectData(parsed);

  if (!data) {
    return null;
  }

  const auctionId = getRequiredString(data, "auctionId");
  const dealerId = getOptionalString(data, "dealerId");

  if (!auctionId || dealerId === null) {
    return null;
  }

  return {
    action: "openAuction",
    data: {
      auctionId,
      dealerId,
    },
  };
}

// #endregion

// #region Wire helpers

/**
 * Converts internal source naming into the public wire-contract naming.
 *
 * Internal source:
 * - MANUAL
 * - AUTO
 *
 * Public source:
 * - MANUAL
 * - AUTO_BID
 */
export function normalizeSource(source: "MANUAL" | "AUTO"): WireEventSource {
  return source === "AUTO" ? "AUTO_BID" : "MANUAL";
}

/**
 * Builds the common envelope shared by every outbound wire event.
 */
export function buildBaseEnvelope<TType extends string, TPayload>(params: {
  type: TType;
  occurredAt?: number;
  auctionId?: string | null;
  dealerId?: string | null;
  seq?: number | null;
  payload: TPayload;
}): WireBaseEvent<TType, TPayload> {
  return {
    type: params.type,
    version: WIRE_VERSION,
    occurredAt: params.occurredAt ?? Date.now(),
    auctionId: params.auctionId ?? null,
    dealerId: params.dealerId ?? null,
    seq: params.seq ?? null,
    payload: params.payload,
  };
}

// #endregion
import type { SnapshotEvent } from "../types/core.types.js";

// #region Server-local helpers

/**
 * Extracts the dealerId from a snapshot event when available.
 */
export function extractDealerIdFromSnapshot(
  snapshot: SnapshotEvent | undefined,
): string | undefined {
  return snapshot?.auction?.dealerId;
}

/**
 * Standardized error returned when the authenticated token identity
 * does not match the bidder identity attached to the socket connection.
 */
export function buildIdentityMismatchError() {
  return {
    type: "error" as const,
    code: "NOT_AUTHORIZED",
    message: "Token identity does not match the connected bidder.",
  };
}

// #endregion
import jwt, { type JwtHeader, type JwtPayload } from "jsonwebtoken";
import jwksClient from "jwks-rsa";

import { env } from "./config.js";
import { AuctionStateRepository } from "./repositories/core.repositories.js";
import type { ErrorEvent } from "./types/core.types.js";
import { normalizeStringArray } from "./utils/utils.js";

// #region Public auth contracts

export type AuthenticatedUser = {
  bidderId: string;
  principalId: string;
  dealerIds: string[];
  auctionIds: string[];
  scopes: string[];
  token: string;
  rawClaims: JwtPayload;
};

// #endregion

// #region Internal helpers

/**
 * Normalizes the raw Authorization token value.
 *
 * Supports both:
 * - plain JWT strings
 * - values prefixed with "Bearer "
 */
function toTokenString(rawToken: string): string {
  const trimmed = rawToken.trim();

  if (trimmed.toLowerCase().startsWith("bearer ")) {
    return trimmed.slice(7).trim();
  }

  return trimmed;
}

// #endregion

// #region Auth service

/**
 * Service responsible for validating JWT tokens against the configured
 * issuer, audience and JWKS endpoint.
 */
export class AuthService {
  private readonly client = jwksClient({
    jwksUri: env.auth.jwksUrl,
    cache: true,
    cacheMaxEntries: 5,
    cacheMaxAge: 10 * 60 * 1000,
    rateLimit: true,
    jwksRequestsPerMinute: 10,
  });

  /**
   * Resolves the public signing key associated with the token header `kid`.
   */
  private async getSigningKey(header: JwtHeader): Promise<string> {
    if (!header.kid) {
      throw new Error("Missing kid in token header.");
    }

    const key = await this.client.getSigningKey(header.kid);
    return key.getPublicKey();
  }

  /**
   * Validates a raw JWT token and returns either:
   * - an authenticated user projection
   * - a standardized error event
   *
   * This preserves the current validation rules and public return shape.
   */
  async validateToken(
    rawToken?: string,
  ): Promise<
    | { ok: true; user: AuthenticatedUser }
    | { ok: false; error: ErrorEvent }
  > {
    try {
      const safeRawToken = typeof rawToken === "string" ? rawToken : "";
      const token = toTokenString(safeRawToken);

      if (!token) {
        return {
          ok: false,
          error: {
            type: "error",
            code: "TOKEN_INVALID",
            message: "Token is required.",
          },
        };
      }

      const decoded = jwt.decode(token, { complete: true });

      if (!decoded || typeof decoded !== "object" || !decoded.header) {
        return {
          ok: false,
          error: {
            type: "error",
            code: "TOKEN_INVALID",
            message: "Token could not be decoded.",
          },
        };
      }

      const publicKey = await this.getSigningKey(decoded.header as JwtHeader);

      const verified = jwt.verify(token, publicKey, {
        algorithms: [...env.auth.allowedAlgorithms],
        issuer: env.auth.issuer,
        audience: env.auth.audience,
      });

      if (typeof verified !== "object" || verified === null) {
        return {
          ok: false,
          error: {
            type: "error",
            code: "TOKEN_INVALID",
            message: "Token payload is invalid.",
          },
        };
      }

      const claims = verified as JwtPayload & {
        bidderId?: unknown;
        principalId?: unknown;
        dealerIds?: unknown;
        auctionIds?: unknown;
        scope?: unknown;
      };

      const bidderId =
        typeof claims.bidderId === "string" && claims.bidderId.trim()
          ? claims.bidderId.trim()
          : null;

      const principalId =
        typeof claims.principalId === "string" && claims.principalId.trim()
          ? claims.principalId.trim()
          : typeof claims.sub === "string" && claims.sub.trim()
            ? claims.sub.trim()
            : null;

      if (!bidderId || !principalId) {
        return {
          ok: false,
          error: {
            type: "error",
            code: "TOKEN_INVALID",
            message: "Token does not contain bidderId/principalId.",
          },
        };
      }

      return {
        ok: true,
        user: {
          bidderId,
          principalId,
          dealerIds: normalizeStringArray(claims.dealerIds),
          auctionIds: normalizeStringArray(claims.auctionIds),
          scopes: normalizeStringArray(claims.scope),
          token,
          rawClaims: claims,
        },
      };
    } catch {
      return {
        ok: false,
        error: {
          type: "error",
          code: "TOKEN_INVALID",
          message: "JWT validation failed.",
        },
      };
    }
  }
}

// #endregion

// #region Authorization service

/**
 * Service responsible for authorizing access to an auction based on:
 * - explicit auction grants
 * - wildcard auction grants
 * - dealer-based grants
 *
 * If the auction does not exist, the current behavior is to allow access.
 */
export class AuthorizationService {
  constructor(
    private readonly auctionStateRepository: AuctionStateRepository,
  ) {}

  /**
   * Validates whether the authenticated user can access the provided auction.
   */
  async authorizeAuctionAccess(
    user: AuthenticatedUser,
    auctionId: string,
  ): Promise<
    | { ok: true }
    | { ok: false; error: ErrorEvent }
  > {
    if (user.auctionIds.includes("*") || user.auctionIds.includes(auctionId)) {
      return { ok: true };
    }

    const state = await this.auctionStateRepository.getByAuctionId(auctionId);

    if (!state) {
      return { ok: true };
    }

    if (
      user.dealerIds.includes("*") ||
      user.dealerIds.includes(state.dealerId)
    ) {
      return { ok: true };
    }

    return {
      ok: false,
      error: {
        type: "error",
        code: "NOT_AUTHORIZED",
        message: `User ${user.bidderId} is not authorized for auction ${auctionId}.`,
      },
    };
  }
}

// #endregion
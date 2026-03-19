import {
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";

import { TABLE_NAMES, dynamoDbDocumentClient } from "../config.js";
import type {
  AuctionClosedEvent,
  AuctionOpenedEvent,
  AuctionState,
  AutoBidConfigItem,
  BidAcceptedEvent,
  BidLogEntry,
  BidRejectedEvent,
  ConnectionRegistryItem,
  ErrorEvent,
  LeaderChangedEvent,
  MaxBidCanceledEvent,
  MaxBidConfiguredEvent,
  ServerEvent,
  SnapshotEvent,
  SubscriptionScope,
} from "../types/core.types.js";
import {
  AUCTION_STATE_SK,
  CONNECTION_META_SK,
  buildAuctionStatePk,
  buildAutoBidConfigPk,
  buildAutoBidConfigSk,
  buildBidLogPk,
  buildBidLogSk,
  buildConnectionPk,
} from "../utils/core.utils.js";
import {
  AuctionStateRepository,
  AutoBidConfigRepository,
  BidLogRepository,
  ConnectionRegistryRepository,
} from "../repositories/core.repositories.js";

// #region Subscription service types

type RegisterConnectionParams = {
  connectionId: string;
  bidderId: string;
};

type SubscribeParams = {
  connectionId: string;
  bidderId: string;
  scope: SubscriptionScope;
};

type UnsubscribeParams = {
  connectionId: string;
  scope: SubscriptionScope;
};

type SubscribeResult = {
  connection: ConnectionRegistryItem;
  snapshots: SnapshotEvent[];
};

type UnsubscribeResult = {
  connection: ConnectionRegistryItem;
};

// #endregion

// #region Subscription service

/**
 * Service responsible for registering connections and managing persisted
 * subscription scope for auctions and dealers.
 *
 * A conexão é representada por dois tipos de item na ConnectionRegistryTable:
 *   - Item META  (SK = META):              metadados da conexão
 *   - Itens SUB  (SK = SUB#AUC#... | SUB#DEALER#...): uma subscription por item
 */
export class SubscriptionService {
  constructor(
    private readonly auctionStateRepository: AuctionStateRepository,
    private readonly connectionRegistryRepository: ConnectionRegistryRepository,
  ) { }

  async registerConnection(
    params: RegisterConnectionParams,
  ): Promise<ConnectionRegistryItem> {
    const { connectionId, bidderId } = params;

    const existing =
      await this.connectionRegistryRepository.getByConnectionId(connectionId);

    const now = Date.now();
    const ttl = Math.floor(Date.now() / 1000) + 60 * 60;

    const connection: ConnectionRegistryItem = {
      pk: buildConnectionPk(connectionId),
      sk: CONNECTION_META_SK,
      connectionId,
      bidderId,
      principalId: bidderId,
      connectedAt: existing?.connectedAt ?? now,
      lastSeenAt: now,
      ttl,
    };

    await this.connectionRegistryRepository.save(connection);

    return connection;
  }

  async subscribe(params: SubscribeParams): Promise<SubscribeResult> {
    const { connectionId, bidderId, scope } = params;

    const existing =
      await this.connectionRegistryRepository.getByConnectionId(connectionId);

    const now = Date.now();
    const ttl = Math.floor(Date.now() / 1000) + 60 * 60;

    // Upsert META item
    const connection: ConnectionRegistryItem = {
      pk: buildConnectionPk(connectionId),
      sk: CONNECTION_META_SK,
      connectionId,
      bidderId,
      principalId: bidderId,
      connectedAt: existing?.connectedAt ?? now,
      lastSeenAt: now,
      ttl,
    };

    await this.connectionRegistryRepository.save(connection);

    // Persist each auction subscription as an independent item
    for (const auctionId of scope.auctionIds) {
      await this.connectionRegistryRepository.addAuctionSubscription({
        connectionId,
        auctionId,
        principalId: bidderId,
        ttl,
      });
    }

    // Persist each dealer subscription as an independent item
    for (const dealerId of scope.dealerIds) {
      await this.connectionRegistryRepository.addDealerSubscription({
        connectionId,
        dealerId,
        principalId: bidderId,
        ttl,
      });
    }

    // Fetch current subscriptions to return the full updated state
    const subscriptions =
      await this.connectionRegistryRepository.getSubscriptions(connectionId);

    const snapshots: SnapshotEvent[] = [];

    for (const auctionId of scope.auctionIds) {
      const auctionState =
        await this.auctionStateRepository.getByAuctionId(auctionId);

      snapshots.push({
        type: "snapshot",
        auctionId,
        auction: auctionState,
      });
    }

    return {
      connection: {
        ...connection,
        auctionSubscriptions: subscriptions.auctionSubscriptions,
        dealerSubscriptions: subscriptions.dealerSubscriptions,
      } as any,
      snapshots,
    };
  }

  async unsubscribe(
    params: UnsubscribeParams,
  ): Promise<UnsubscribeResult | null> {
    const { connectionId, scope } = params;

    const existing =
      await this.connectionRegistryRepository.getByConnectionId(connectionId);

    if (!existing) {
      return null;
    }

    for (const auctionId of scope.auctionIds) {
      await this.connectionRegistryRepository.removeAuctionSubscription({
        connectionId,
        auctionId,
      });
    }

    for (const dealerId of scope.dealerIds) {
      await this.connectionRegistryRepository.removeDealerSubscription({
        connectionId,
        dealerId,
      });
    }

    const subscriptions =
      await this.connectionRegistryRepository.getSubscriptions(connectionId);

    return {
      connection: {
        ...existing,
        auctionSubscriptions: subscriptions.auctionSubscriptions,
        dealerSubscriptions: subscriptions.dealerSubscriptions,
      } as any,
    };
  }
}

// #endregion

// #region Bidding service types

type PlaceBidParams = {
  auctionId: string;
  bidderId: string;
  bidAmount: number;
  timestamp: number;
  source: "MANUAL" | "AUTO";
};

type PlaceBidResult =
  | {
    accepted: true;
    isReplay: boolean;
    nextState: AuctionState;
    bidAccepted: BidAcceptedEvent;
    leaderChanged: LeaderChangedEvent | null;
    snapshot: SnapshotEvent;
  }
  | {
    accepted: false;
    isReplay: boolean;
    bidRejected: BidRejectedEvent;
  };

// #endregion

// #region Bidding service

/**
 * Service responsible for bid validation, optimistic concurrency handling
 * and persisted bid log registration.
 */
export class BiddingService {
  constructor(
    private readonly auctionStateRepository: AuctionStateRepository,
    private readonly bidLogRepository: BidLogRepository,
  ) { }

  private async createRejectedBidResult(params: {
    auctionId: string;
    bidderId: string;
    bidAmount: number;
    timestamp: number;
    reason: string;
    source: "MANUAL" | "AUTO";
    isReplay?: boolean;
  }): Promise<PlaceBidResult> {
    const {
      auctionId,
      bidderId,
      bidAmount,
      timestamp,
      reason,
      source,
      isReplay,
    } = params;

    const existing = await this.bidLogRepository.getByNaturalKey({
      auctionId,
      bidderId,
      timestamp,
    });

    if (!existing) {
      const rejectedLogEntry: BidLogEntry = {
        pk: buildBidLogPk(auctionId),
        sk: buildBidLogSk(timestamp, bidderId),
        auctionId,
        bidderId,
        bidAmount,
        timestamp,
        resultValid: false,
        resultReason: reason,
      };

      await this.bidLogRepository.create(rejectedLogEntry);
    }

    return {
      accepted: false,
      isReplay: isReplay ?? false,
      bidRejected: {
        type: "bidRejected",
        auctionId,
        bidderId,
        bidAmount,
        timestamp,
        reason,
        source,
      },
    };
  }

  private async buildAcceptedReplayResult(params: {
    auctionId: string;
    bidderId: string;
    bidAmount: number;
    timestamp: number;
    source: "MANUAL" | "AUTO";
  }): Promise<PlaceBidResult> {
    const { auctionId, bidderId, bidAmount, timestamp, source } = params;

    const currentState =
      await this.auctionStateRepository.getByAuctionId(auctionId);

    if (!currentState) {
      return this.createRejectedBidResult({
        auctionId,
        bidderId,
        bidAmount,
        timestamp,
        reason: "AUCTION_NOT_FOUND",
        source,
        isReplay: true,
      });
    }

    const isCurrentLeader =
      currentState.leaderBidderId === bidderId &&
      currentState.leaderBidAmount === bidAmount &&
      currentState.leaderTimestamp === timestamp;

    return {
      accepted: true,
      isReplay: true,
      nextState: currentState,
      bidAccepted: {
        type: "bidAccepted",
        auctionId,
        bidderId,
        bidAmount,
        timestamp,
        seq: currentState.seq,
        source,
      },
      leaderChanged: isCurrentLeader
        ? {
          type: "leaderChanged",
          auctionId,
          leaderBidderId: currentState.leaderBidderId ?? bidderId,
          leaderBidAmount: currentState.leaderBidAmount ?? bidAmount,
          leaderTimestamp: currentState.leaderTimestamp ?? timestamp,
          previousLeaderBidderId: currentState.prevLeaderBidderId,
          previousLeaderBidAmount: currentState.prevLeaderBidAmount,
          previousLeaderTimestamp: currentState.prevLeaderTimestamp,
          seq: currentState.seq,
          source,
        }
        : null,
      snapshot: {
        type: "snapshot",
        auctionId,
        auction: currentState,
      },
    };
  }

  private async tryPlaceBidOnce(params: {
    state: AuctionState;
    auctionId: string;
    bidderId: string;
    bidAmount: number;
    timestamp: number;
  }): Promise<
    | {
      ok: true;
      nextState: AuctionState;
    }
    | {
      ok: false;
      reason:
      | "INVALID_BID_AMOUNT"
      | "AUCTION_CLOSED"
      | "MIN_INCREMENT_NOT_REACHED"
      | "BID_CONFLICT";
    }
  > {
    const { state, auctionId, bidderId, bidAmount, timestamp } = params;

    if (!Number.isFinite(bidAmount) || bidAmount <= 0) {
      return {
        ok: false,
        reason: "INVALID_BID_AMOUNT",
      };
    }

    if (state.status !== "OPEN") {
      return {
        ok: false,
        reason: "AUCTION_CLOSED",
      };
    }

    const currentLeaderBidAmount = state.leaderBidAmount ?? 0;
    const minimumNextBid =
      state.leaderBidAmount === null ? 1 : currentLeaderBidAmount + 100;

    if (bidAmount < minimumNextBid) {
      return {
        ok: false,
        reason: "MIN_INCREMENT_NOT_REACHED",
      };
    }

    const nextState: AuctionState = {
      ...state,
      prevLeaderBidderId: state.leaderBidderId,
      prevLeaderBidAmount: state.leaderBidAmount,
      prevLeaderTimestamp: state.leaderTimestamp,
      leaderBidderId: bidderId,
      leaderBidAmount: bidAmount,
      leaderTimestamp: timestamp,
      seq: state.seq + 1,
      updatedAt: timestamp,
    };

    const acceptedLogEntry: BidLogEntry = {
      pk: buildBidLogPk(auctionId),
      sk: buildBidLogSk(timestamp, bidderId),
      auctionId,
      bidderId,
      bidAmount,
      timestamp,
      resultValid: true,
      resultReason: null,
    };

    try {
      await dynamoDbDocumentClient.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: TABLE_NAMES.auctionState,
                Key: {
                  pk: buildAuctionStatePk(auctionId),
                  sk: AUCTION_STATE_SK,
                },
                UpdateExpression:
                  "SET prevLeaderBidderId = :prevLeaderBidderId, " +
                  "prevLeaderBidAmount = :prevLeaderBidAmount, " +
                  "prevLeaderTimestamp = :prevLeaderTimestamp, " +
                  "leaderBidderId = :leaderBidderId, " +
                  "leaderBidAmount = :leaderBidAmount, " +
                  "leaderTimestamp = :leaderTimestamp, " +
                  "seq = :nextSeq, " +
                  "updatedAt = :updatedAt",
                ConditionExpression:
                  "attribute_exists(pk) AND #status = :openStatus AND seq = :expectedSeq",
                ExpressionAttributeNames: {
                  "#status": "status",
                },
                ExpressionAttributeValues: {
                  ":prevLeaderBidderId": state.leaderBidderId,
                  ":prevLeaderBidAmount": state.leaderBidAmount,
                  ":prevLeaderTimestamp": state.leaderTimestamp,
                  ":leaderBidderId": bidderId,
                  ":leaderBidAmount": bidAmount,
                  ":leaderTimestamp": timestamp,
                  ":nextSeq": state.seq + 1,
                  ":updatedAt": timestamp,
                  ":openStatus": "OPEN",
                  ":expectedSeq": state.seq,
                },
              },
            },
            {
              Put: {
                TableName: TABLE_NAMES.bidLog,
                Item: acceptedLogEntry,
                ConditionExpression:
                  "attribute_not_exists(pk) AND attribute_not_exists(sk)",
              },
            },
          ],
        }),
      );
    } catch {
      return {
        ok: false,
        reason: "BID_CONFLICT",
      };
    }

    return {
      ok: true,
      nextState,
    };
  }

  async placeBid(params: PlaceBidParams): Promise<PlaceBidResult> {
    const { auctionId, bidderId, bidAmount, timestamp, source } = params;

    const existing = await this.bidLogRepository.getByNaturalKey({
      auctionId,
      bidderId,
      timestamp,
    });

    if (existing) {
      if (existing.resultValid) {
        return this.buildAcceptedReplayResult({
          auctionId,
          bidderId,
          bidAmount: existing.bidAmount,
          timestamp: existing.timestamp,
          source,
        });
      }

      return this.createRejectedBidResult({
        auctionId,
        bidderId,
        bidAmount: existing.bidAmount,
        timestamp: existing.timestamp,
        reason: existing.resultReason ?? "INTERNAL_ERROR",
        source,
        isReplay: true,
      });
    }

    const maxAttempts = 5;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const state = await this.auctionStateRepository.getByAuctionId(auctionId);

      if (!state) {
        return this.createRejectedBidResult({
          auctionId,
          bidderId,
          bidAmount,
          timestamp,
          reason: "AUCTION_NOT_FOUND",
          source,
        });
      }

      const result = await this.tryPlaceBidOnce({
        state,
        auctionId,
        bidderId,
        bidAmount,
        timestamp,
      });

      if (result.ok) {
        const nextState = result.nextState;

        return {
          accepted: true,
          isReplay: false,
          nextState,
          bidAccepted: {
            type: "bidAccepted",
            auctionId,
            bidderId,
            bidAmount,
            timestamp,
            seq: nextState.seq,
            source,
          },
          leaderChanged: {
            type: "leaderChanged",
            auctionId,
            leaderBidderId: bidderId,
            leaderBidAmount: bidAmount,
            leaderTimestamp: timestamp,
            previousLeaderBidderId: nextState.prevLeaderBidderId,
            previousLeaderBidAmount: nextState.prevLeaderBidAmount,
            previousLeaderTimestamp: nextState.prevLeaderTimestamp,
            seq: nextState.seq,
            source,
          },
          snapshot: {
            type: "snapshot",
            auctionId,
            auction: nextState,
          },
        };
      }

      if (result.reason === "BID_CONFLICT") {
        const replay = await this.bidLogRepository.getByNaturalKey({
          auctionId,
          bidderId,
          timestamp,
        });

        if (replay) {
          if (replay.resultValid) {
            return this.buildAcceptedReplayResult({
              auctionId,
              bidderId,
              bidAmount: replay.bidAmount,
              timestamp: replay.timestamp,
              source,
            });
          }

          return this.createRejectedBidResult({
            auctionId,
            bidderId,
            bidAmount: replay.bidAmount,
            timestamp: replay.timestamp,
            reason: replay.resultReason ?? "INTERNAL_ERROR",
            source,
            isReplay: true,
          });
        }

        continue;
      }

      return this.createRejectedBidResult({
        auctionId,
        bidderId,
        bidAmount,
        timestamp,
        reason: result.reason,
        source,
      });
    }

    const latestState =
      await this.auctionStateRepository.getByAuctionId(auctionId);

    if (!latestState) {
      return this.createRejectedBidResult({
        auctionId,
        bidderId,
        bidAmount,
        timestamp,
        reason: "AUCTION_NOT_FOUND",
        source,
      });
    }

    if (latestState.status !== "OPEN") {
      return this.createRejectedBidResult({
        auctionId,
        bidderId,
        bidAmount,
        timestamp,
        reason: "AUCTION_CLOSED",
        source,
      });
    }

    const latestLeaderBidAmount = latestState.leaderBidAmount ?? 0;
    const latestMinimumNextBid =
      latestState.leaderBidAmount === null ? 1 : latestLeaderBidAmount + 100;

    if (bidAmount < latestMinimumNextBid) {
      return this.createRejectedBidResult({
        auctionId,
        bidderId,
        bidAmount,
        timestamp,
        reason: "MIN_INCREMENT_NOT_REACHED",
        source,
      });
    }

    return this.createRejectedBidResult({
      auctionId,
      bidderId,
      bidAmount,
      timestamp,
      reason: "BID_CONFLICT_RETRY",
      source,
    });
  }
}

// #endregion

// #region Auto-bid service types

type SetMaxBidParams = {
  auctionId: string;
  bidderId: string;
  maxBidAmount: number;
};

type SetMaxBidResult =
  | {
    ok: true;
    event: MaxBidConfiguredEvent;
  }
  | {
    ok: false;
    error: ErrorEvent;
  };

type CancelMaxBidParams = {
  auctionId: string;
  bidderId: string;
};

type CancelMaxBidResult =
  | {
    ok: true;
    event: MaxBidCanceledEvent;
  }
  | {
    ok: false;
    error: ErrorEvent;
  };

type AutoBidEventEmitter = (events: ServerEvent[]) => Promise<void> | void;

// #endregion

// #region Auto-bid service

/**
 * Service responsible for configuring and resolving automatic bidding.
 */
export class AutoBidService {
  /**
   * Version counter used to invalidate in-flight auto-bid resolution loops
   * whenever max-bid configuration changes for the same auction.
   */
  private readonly auctionResolutionVersions = new Map<string, number>();

  /**
   * Ensures there is only one auto-bid resolution flow running per auction.
   */
  private readonly runningResolutions = new Map<string, Promise<ServerEvent[]>>();

  constructor(
    private readonly auctionStateRepository: AuctionStateRepository,
    private readonly autoBidConfigRepository: AutoBidConfigRepository,
    private readonly biddingService: BiddingService,
  ) { }

  /**
   * Returns the current invalidation version for an auction.
   */
  private getAuctionResolutionVersion(auctionId: string): number {
    return this.auctionResolutionVersions.get(auctionId) ?? 0;
  }

  /**
   * Increments the invalidation version for an auction, forcing any in-flight
   * resolver loop to stop on its next consistency check.
   */
  private bumpAuctionResolutionVersion(auctionId: string): number {
    const nextVersion = this.getAuctionResolutionVersion(auctionId) + 1;
    this.auctionResolutionVersions.set(auctionId, nextVersion);
    return nextVersion;
  }

  /**
   * Appends emitted events to the accumulated list and forwards them
   * immediately to the optional emitter callback.
   */
  private async emitResolvedEvents(
    emittedEvents: ServerEvent[],
    nextEvents: ServerEvent[],
    onEvents?: AutoBidEventEmitter,
  ): Promise<void> {
    if (!nextEvents.length) {
      return;
    }

    emittedEvents.push(...nextEvents);

    if (onEvents) {
      await onEvents(nextEvents);
    }
  }

  async setMaxBid(params: SetMaxBidParams): Promise<SetMaxBidResult> {
    const { auctionId, bidderId, maxBidAmount } = params;

    if (!Number.isFinite(maxBidAmount) || maxBidAmount <= 0) {
      return {
        ok: false,
        error: {
          type: "error",
          code: "INVALID_MAX_BID_AMOUNT",
          message: "maxBidAmount must be greater than zero.",
        },
      };
    }

    const state = await this.auctionStateRepository.getByAuctionId(auctionId);

    if (!state) {
      return {
        ok: false,
        error: {
          type: "error",
          code: "AUCTION_NOT_FOUND",
          message: "Auction not found.",
        },
      };
    }

    if (state.status !== "OPEN") {
      return {
        ok: false,
        error: {
          type: "error",
          code: "AUCTION_CLOSED",
          message: "Auction is closed.",
        },
      };
    }

    const now = Date.now();
    const existing =
      await this.autoBidConfigRepository.getByAuctionIdAndBidderId(
        auctionId,
        bidderId,
      );

    const item: AutoBidConfigItem = {
      pk: buildAutoBidConfigPk(auctionId),
      sk: buildAutoBidConfigSk(bidderId),
      auctionId,
      bidderId,
      maxBidAmount,
      isActive: true,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    await this.autoBidConfigRepository.save(item);

    this.bumpAuctionResolutionVersion(auctionId);

    return {
      ok: true,
      event: {
        type: "maxBidConfigured",
        auctionId,
        bidderId,
        maxBidAmount,
        updatedAt: now,
      },
    };
  }

  async cancelMaxBid(params: CancelMaxBidParams): Promise<CancelMaxBidResult> {
    const { auctionId, bidderId } = params;

    const state = await this.auctionStateRepository.getByAuctionId(auctionId);

    if (!state) {
      return {
        ok: false,
        error: {
          type: "error",
          code: "AUCTION_NOT_FOUND",
          message: "Auction not found.",
        },
      };
    }

    const now = Date.now();
    const existing =
      await this.autoBidConfigRepository.getByAuctionIdAndBidderId(
        auctionId,
        bidderId,
      );

    if (existing) {
      await this.autoBidConfigRepository.save({
        ...existing,
        isActive: false,
        updatedAt: now,
      });
    }

    this.bumpAuctionResolutionVersion(auctionId);

    return {
      ok: true,
      event: {
        type: "maxBidCanceled",
        auctionId,
        bidderId,
        updatedAt: now,
      },
    };
  }

  private pickBestAutoBidCandidate(
    state: AuctionState,
    configs: AutoBidConfigItem[],
  ): AutoBidConfigItem | null {
    const minimumNextBid =
      state.leaderBidAmount === null ? 1 : state.leaderBidAmount + 100;

    const currentLeaderBidderId = state.leaderBidderId;

    const eligible = configs.filter((config) => {
      if (!config.isActive) {
        return false;
      }

      if (config.bidderId === currentLeaderBidderId) {
        return false;
      }

      return config.maxBidAmount >= minimumNextBid;
    });

    if (!eligible.length) {
      return null;
    }

    eligible.sort((left, right) => {
      if (right.maxBidAmount !== left.maxBidAmount) {
        return right.maxBidAmount - left.maxBidAmount;
      }

      if (left.createdAt !== right.createdAt) {
        return left.createdAt - right.createdAt;
      }

      return left.bidderId.localeCompare(right.bidderId);
    });

    return eligible[0] ?? null;
  }

  private static readonly AUTO_BID_DELAY_MS = 5_000;

  /**
   * Waits for AUTO_BID_DELAY_MS, but resolves early quando a resolutionVersion
   * mudar — garantindo que set/cancel max-bid durante o delay seja respeitado
   * imediatamente em vez de aguardar o timer inteiro.
   *
   * @returns true  — delay concluído normalmente, loop pode continuar
   * @returns false — versão mudou durante o delay, loop deve parar
   */
  private delayWithVersionCheck(
    auctionId: string,
    expectedVersion: number,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const POLL_INTERVAL_MS = 100;
      let elapsed = 0;

      const tick = () => {
        if (this.getAuctionResolutionVersion(auctionId) !== expectedVersion) {
          resolve(false);
          return;
        }

        elapsed += POLL_INTERVAL_MS;

        if (elapsed >= AutoBidService.AUTO_BID_DELAY_MS) {
          resolve(true);
          return;
        }

        setTimeout(tick, POLL_INTERVAL_MS);
      };

      setTimeout(tick, POLL_INTERVAL_MS);
    });
  }

  /**
   * Internal resolver loop for a single auction execution.
   * It stops as soon as:
   * - the auction is no longer OPEN
   * - there is no eligible auto-bid candidate
   * - the resolution version changes due to set/cancel max-bid
   */
  private async resolveAuctionInternal(
    auctionId: string,
    onEvents?: AutoBidEventEmitter,
  ): Promise<ServerEvent[]> {
    const emittedEvents: ServerEvent[] = [];
    const resolutionVersion = this.getAuctionResolutionVersion(auctionId);

    while (true) {
      if (this.getAuctionResolutionVersion(auctionId) !== resolutionVersion) {
        break;
      }

      const state = await this.auctionStateRepository.getByAuctionId(auctionId);

      if (!state || state.status !== "OPEN") {
        break;
      }

      if (this.getAuctionResolutionVersion(auctionId) !== resolutionVersion) {
        break;
      }

      const configs =
        await this.autoBidConfigRepository.listActiveByAuctionId(auctionId);

      if (this.getAuctionResolutionVersion(auctionId) !== resolutionVersion) {
        break;
      }

      const candidate = this.pickBestAutoBidCandidate(state, configs);

      if (!candidate) {
        break;
      }

      const nextBidAmount =
        state.leaderBidAmount === null ? 1 : state.leaderBidAmount + 100;

      const result = await this.biddingService.placeBid({
        auctionId,
        bidderId: candidate.bidderId,
        bidAmount: nextBidAmount,
        timestamp: Date.now(),
        source: "AUTO",
      });

      if (!result.accepted) {
        if (
          result.bidRejected.reason === "BID_CONFLICT_RETRY" &&
          this.getAuctionResolutionVersion(auctionId) === resolutionVersion
        ) {
          continue;
        }

        await this.emitResolvedEvents(
          emittedEvents,
          [result.bidRejected],
          onEvents,
        );

        break;
      }

      const nextEvents: ServerEvent[] = [result.bidAccepted];

      if (result.leaderChanged) {
        nextEvents.push(result.leaderChanged);
      }

      nextEvents.push(result.snapshot);

      await this.emitResolvedEvents(emittedEvents, nextEvents, onEvents);

      if (this.getAuctionResolutionVersion(auctionId) !== resolutionVersion) {
        break;
      }

      const shouldContinue = await this.delayWithVersionCheck(
        auctionId,
        resolutionVersion,
      );

      if (!shouldContinue) {
        break;
      }
    }
    
    return emittedEvents;
  }

  /**
   * Public resolver entrypoint.
   * Guarantees only one resolution flow per auction and supports
   * incremental event emission.
   */
  async resolveAuction(
    auctionId: string,
    onEvents?: AutoBidEventEmitter,
  ): Promise<ServerEvent[]> {
    const previousRun =
      this.runningResolutions.get(auctionId) ?? Promise.resolve([]);

    const currentRun = previousRun
      .catch(() => [])
      .then(() => this.resolveAuctionInternal(auctionId, onEvents))
      .finally(() => {
        if (this.runningResolutions.get(auctionId) === currentRun) {
          this.runningResolutions.delete(auctionId);
        }
      });

    this.runningResolutions.set(auctionId, currentRun);

    return currentRun;
  }
}

// #endregion

// #region Lifecycle service types

type OpenAuctionParams = {
  auctionId: string;
  dealerId: string;
};

type OpenAuctionResult =
  | {
    ok: true;
    auctionOpened: AuctionOpenedEvent;
    snapshot: SnapshotEvent;
  }
  | {
    ok: false;
    error: ErrorEvent;
  };

type CloseAuctionParams = {
  auctionId: string;
};

type CloseAuctionResult =
  | {
    ok: true;
    auctionClosed: AuctionClosedEvent;
    snapshot: SnapshotEvent;
  }
  | {
    ok: false;
    error: ErrorEvent;
  };

// #endregion

// #region Lifecycle service

/**
 * Service responsible for opening and closing auctions while preserving
 * optimistic concurrency guarantees in the persisted auction state.
 */
export class AuctionLifecycleService {
  constructor(
    private readonly auctionStateRepository: AuctionStateRepository,
  ) { }

  async openAuction(params: OpenAuctionParams): Promise<OpenAuctionResult> {
    const { auctionId, dealerId } = params;

    const state = await this.auctionStateRepository.getByAuctionId(auctionId);
    const openedAt = Date.now();

    if (!state) {
      const nextState: AuctionState = {
        pk: buildAuctionStatePk(auctionId),
        sk: AUCTION_STATE_SK,
        auctionId,
        dealerId,
        status: "OPEN",
        leaderBidderId: null,
        leaderBidAmount: null,
        leaderTimestamp: null,
        prevLeaderBidderId: null,
        prevLeaderBidAmount: null,
        prevLeaderTimestamp: null,
        winnerBidderId: null,
        finalBid: null,
        seq: 1,
        updatedAt: openedAt,
      };

      await this.auctionStateRepository.save(nextState);

      return {
        ok: true,
        auctionOpened: {
          type: "auctionOpened",
          auctionId,
          dealerId,
          openedAt,
          seq: nextState.seq,
        },
        snapshot: {
          type: "snapshot",
          auctionId,
          auction: nextState,
        },
      };
    }

    if (state.status === "OPEN") {
      return {
        ok: false,
        error: {
          type: "error",
          code: "AUCTION_ALREADY_OPEN",
          message: "Auction is already open.",
        },
      };
    }

    try {
      await dynamoDbDocumentClient.send(
        new UpdateCommand({
          TableName: TABLE_NAMES.auctionState,
          Key: {
            pk: buildAuctionStatePk(auctionId),
            sk: AUCTION_STATE_SK,
          },
          UpdateExpression:
            "SET #status = :openStatus, " +
            "dealerId = :dealerId, " +
            "leaderBidderId = :leaderBidderId, " +
            "leaderBidAmount = :leaderBidAmount, " +
            "leaderTimestamp = :leaderTimestamp, " +
            "prevLeaderBidderId = :prevLeaderBidderId, " +
            "prevLeaderBidAmount = :prevLeaderBidAmount, " +
            "prevLeaderTimestamp = :prevLeaderTimestamp, " +
            "winnerBidderId = :winnerBidderId, " +
            "finalBid = :finalBid, " +
            "seq = :nextSeq, " +
            "updatedAt = :updatedAt",
          ConditionExpression:
            "attribute_exists(pk) AND #status = :closedStatus AND seq = :expectedSeq",
          ExpressionAttributeNames: {
            "#status": "status",
          },
          ExpressionAttributeValues: {
            ":openStatus": "OPEN",
            ":closedStatus": "CLOSED",
            ":dealerId": dealerId,
            ":leaderBidderId": null,
            ":leaderBidAmount": null,
            ":leaderTimestamp": null,
            ":prevLeaderBidderId": null,
            ":prevLeaderBidAmount": null,
            ":prevLeaderTimestamp": null,
            ":winnerBidderId": null,
            ":finalBid": null,
            ":nextSeq": state.seq + 1,
            ":updatedAt": openedAt,
            ":expectedSeq": state.seq,
          },
        }),
      );
    } catch {
      return {
        ok: false,
        error: {
          type: "error",
          code: "AUCTION_OPEN_CONFLICT",
          message: "Auction state changed while trying to open it.",
        },
      };
    }

    const nextState: AuctionState = {
      ...state,
      dealerId,
      status: "OPEN",
      leaderBidderId: null,
      leaderBidAmount: null,
      leaderTimestamp: null,
      prevLeaderBidderId: null,
      prevLeaderBidAmount: null,
      prevLeaderTimestamp: null,
      winnerBidderId: null,
      finalBid: null,
      seq: state.seq + 1,
      updatedAt: openedAt,
    };

    return {
      ok: true,
      auctionOpened: {
        type: "auctionOpened",
        auctionId,
        dealerId,
        openedAt,
        seq: nextState.seq,
      },
      snapshot: {
        type: "snapshot",
        auctionId,
        auction: nextState,
      },
    };
  }

  async closeAuction(params: CloseAuctionParams): Promise<CloseAuctionResult> {
    const { auctionId } = params;

    const state = await this.auctionStateRepository.getByAuctionId(auctionId);

    if (!state) {
      return {
        ok: false,
        error: {
          type: "error",
          code: "AUCTION_NOT_FOUND",
          message: "Auction not found.",
        },
      };
    }

    if (state.status !== "OPEN") {
      return {
        ok: false,
        error: {
          type: "error",
          code: "AUCTION_ALREADY_CLOSED",
          message: "Auction is already closed.",
        },
      };
    }

    const closedAt = Date.now();

    try {
      await dynamoDbDocumentClient.send(
        new UpdateCommand({
          TableName: TABLE_NAMES.auctionState,
          Key: {
            pk: buildAuctionStatePk(auctionId),
            sk: AUCTION_STATE_SK,
          },
          UpdateExpression:
            "SET #status = :closedStatus, " +
            "winnerBidderId = :winnerBidderId, " +
            "finalBid = :finalBid, " +
            "seq = :nextSeq, " +
            "updatedAt = :updatedAt",
          ConditionExpression:
            "attribute_exists(pk) AND #status = :openStatus AND seq = :expectedSeq",
          ExpressionAttributeNames: {
            "#status": "status",
          },
          ExpressionAttributeValues: {
            ":closedStatus": "CLOSED",
            ":winnerBidderId": state.leaderBidderId,
            ":finalBid": state.leaderBidAmount,
            ":nextSeq": state.seq + 1,
            ":updatedAt": closedAt,
            ":openStatus": "OPEN",
            ":expectedSeq": state.seq,
          },
        }),
      );
    } catch {
      return {
        ok: false,
        error: {
          type: "error",
          code: "AUCTION_CLOSE_CONFLICT",
          message: "Auction state changed while trying to close it.",
        },
      };
    }

    const nextState: AuctionState = {
      ...state,
      status: "CLOSED",
      winnerBidderId: state.leaderBidderId,
      finalBid: state.leaderBidAmount,
      seq: state.seq + 1,
      updatedAt: closedAt,
    };

    return {
      ok: true,
      auctionClosed: {
        type: "auctionClosed",
        auctionId,
        winnerBidderId: nextState.winnerBidderId,
        finalBid: nextState.finalBid,
        closedAt,
        seq: nextState.seq,
      },
      snapshot: {
        type: "snapshot",
        auctionId,
        auction: nextState,
      },
    };
  }
}

// #endregion
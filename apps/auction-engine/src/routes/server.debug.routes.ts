import type { FastifyInstance } from "fastify";

import type {
  AuctionParams,
  AutoBidParams,
  ConnectionParams,
  ResetAuctionBody,
  SeedSampleDataBody,
  ServerDependencies,
} from "../types/server.types.js";
import type {
  AuctionState,
  AutoBidConfigItem,
  BidLogEntry,
  ConnectionRegistryItem,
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
import { broadcastWireEvents } from "../services/server.runtime.service.js";

// #region Debug routes

/**
 * Registers debug endpoints used by local development and automated tests.
 */
export function registerDebugRoutes(
  app: FastifyInstance,
  deps: ServerDependencies,
): void {
  app.post<{ Body: SeedSampleDataBody }>("/debug/seed-sample-data", async (request) => {
    const now = Date.now();

    const auctionId = request.body.auctionId ?? "auc-1001";
    const dealerId = request.body.dealerId ?? "dealer-01";
    const leaderBidderId = request.body.leaderBidderId ?? "u_bidder_1";
    const leaderBidAmount = request.body.leaderBidAmount ?? 10000;
    const autoBidBidderId = request.body.autoBidBidderId ?? "u_bidder_2";
    const maxBidAmount = request.body.maxBidAmount ?? 12000;
    const connectionId = request.body.connectionId ?? "conn-debug-1";

    const auctionState: AuctionState = {
      pk: buildAuctionStatePk(auctionId),
      sk: AUCTION_STATE_SK,
      auctionId,
      dealerId,
      status: "OPEN",
      leaderBidderId,
      leaderBidAmount,
      leaderTimestamp: now,
      prevLeaderBidderId: null,
      prevLeaderBidAmount: null,
      prevLeaderTimestamp: null,
      winnerBidderId: null,
      finalBid: null,
      seq: 1,
      updatedAt: now,
    };

    const bidLogEntry: BidLogEntry = {
      pk: buildBidLogPk(auctionId),
      sk: buildBidLogSk(now, leaderBidderId),
      auctionId,
      bidderId: leaderBidderId,
      bidAmount: leaderBidAmount,
      timestamp: now,
      resultValid: true,
      resultReason: null,
    };

    const autoBidConfig: AutoBidConfigItem = {
      pk: buildAutoBidConfigPk(auctionId),
      sk: buildAutoBidConfigSk(autoBidBidderId),
      auctionId,
      bidderId: autoBidBidderId,
      maxBidAmount,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    const ttl = Math.floor(Date.now() / 1000) + 60 * 60;

    const connectionRegistryItem: ConnectionRegistryItem = {
      pk: buildConnectionPk(connectionId),
      sk: CONNECTION_META_SK,
      connectionId,
      bidderId: leaderBidderId,
      principalId: leaderBidderId,
      connectedAt: now,
      lastSeenAt: now,
      ttl,
    };

    await deps.auctionStateRepository.save(auctionState);
    await deps.connectionRegistryRepository.addAuctionSubscription({
      connectionId, auctionId, principalId: leaderBidderId, ttl,
    });
    await deps.connectionRegistryRepository.addDealerSubscription({
      connectionId, dealerId, principalId: leaderBidderId, ttl,
    });
    await deps.bidLogRepository.create(bidLogEntry);
    await deps.autoBidConfigRepository.save(autoBidConfig);
    await deps.connectionRegistryRepository.save(connectionRegistryItem);

    return {
      message: "Sample data seeded successfully.",
      auctionState,
      bidLogEntry,
      autoBidConfig,
      connectionRegistryItem,
    };
  });

  app.post<{ Body: ResetAuctionBody }>("/debug/reset-auction", async (request) => {
    const now = Date.now();

    const auctionId = request.body.auctionId ?? "auc-1001";
    const dealerId = request.body.dealerId ?? "dealer-01";
    const leaderBidderId = request.body.leaderBidderId ?? "u_bidder_1";
    const leaderBidAmount = request.body.leaderBidAmount ?? 10000;
    const autoBidBidderId = request.body.autoBidBidderId ?? "u_bidder_2";
    const maxBidAmount = request.body.maxBidAmount ?? 12000;
    const includeAutoBid = request.body.includeAutoBid ?? false;

    await deps.auctionStateRepository.deleteByAuctionId(auctionId);
    await deps.bidLogRepository.deleteByAuctionId(auctionId);
    await deps.autoBidConfigRepository.deleteByAuctionId(auctionId);

    const auctionState: AuctionState = {
      pk: buildAuctionStatePk(auctionId),
      sk: AUCTION_STATE_SK,
      auctionId,
      dealerId,
      status: "OPEN",
      leaderBidderId,
      leaderBidAmount,
      leaderTimestamp: now,
      prevLeaderBidderId: null,
      prevLeaderBidAmount: null,
      prevLeaderTimestamp: null,
      winnerBidderId: null,
      finalBid: null,
      seq: 1,
      updatedAt: now,
    };

    const initialBidLogEntry: BidLogEntry = {
      pk: buildBidLogPk(auctionId),
      sk: buildBidLogSk(now, leaderBidderId),
      auctionId,
      bidderId: leaderBidderId,
      bidAmount: leaderBidAmount,
      timestamp: now,
      resultValid: true,
      resultReason: null,
    };

    await deps.auctionStateRepository.save(auctionState);
    await deps.bidLogRepository.create(initialBidLogEntry);

    let autoBidConfig: AutoBidConfigItem | null = null;

    if (includeAutoBid) {
      autoBidConfig = {
        pk: buildAutoBidConfigPk(auctionId),
        sk: buildAutoBidConfigSk(autoBidBidderId),
        auctionId,
        bidderId: autoBidBidderId,
        maxBidAmount,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };

      await deps.autoBidConfigRepository.save(autoBidConfig);
    }

    const connection =
      await deps.connectionRegistryRepository.getByConnectionId("conn-debug-1");

    await broadcastWireEvents(deps, {
      auctionId,
      dealerId,
      events: [
        {
          type: "snapshot",
          auctionId,
          auction: auctionState,
        },
      ],
    });

    return {
      message: "Auction reset successfully.",
      auctionState,
      initialBidLogEntry,
      autoBidConfig,
      connection,
    };
  });

  app.get<{ Params: AuctionParams }>("/debug/auction-state/:auctionId", async (request) => {
    const { auctionId } = request.params;
    const item = await deps.auctionStateRepository.getByAuctionId(auctionId);

    return {
      auctionId,
      item,
    };
  });

  app.get<{ Params: AuctionParams }>("/debug/bid-log/:auctionId", async (request) => {
    const { auctionId } = request.params;
    const items = await deps.bidLogRepository.listByAuctionId(auctionId);

    return {
      auctionId,
      items,
    };
  });

  app.get<{ Params: ConnectionParams }>("/debug/connection/:connectionId", async (request) => {
    const { connectionId } = request.params;
    const item =
      await deps.connectionRegistryRepository.getByConnectionId(connectionId);
    const subscriptions =
      await deps.connectionRegistryRepository.getSubscriptions(connectionId);

    return {
      connectionId,
      item: {
        ...item,
        auctionSubscriptions: subscriptions.auctionSubscriptions,
        dealerSubscriptions: subscriptions.dealerSubscriptions,
      },
    };
  });

  app.get<{ Params: AuctionParams }>("/debug/auto-bids/:auctionId", async (request) => {
    const { auctionId } = request.params;
    const items = await deps.autoBidConfigRepository.listByAuctionId(auctionId);

    return {
      auctionId,
      items,
    };
  });

  app.get<{ Params: AutoBidParams }>(
    "/debug/auto-bid/:auctionId/:bidderId",
    async (request) => {
      const { auctionId, bidderId } = request.params;
      const item =
        await deps.autoBidConfigRepository.getByAuctionIdAndBidderId(
          auctionId,
          bidderId,
        );

      return {
        auctionId,
        bidderId,
        item,
      };
    },
  );
}

// #endregion
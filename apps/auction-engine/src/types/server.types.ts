import type { WebSocket } from "ws";

import type { AuthService, AuthorizationService } from "../auth.js";
import type { InMemorySocketHub } from "../core.js";
import type {
  AuctionStateRepository,
  AutoBidConfigRepository,
  BidLogRepository,
  ConnectionRegistryRepository,
} from "../repositories/core.repositories.js";
import type {
  AuctionLifecycleService,
  AutoBidService,
  BiddingService,
  SubscriptionService,
} from "../services/core.services.js";

// #region HTTP request/query contracts

export type SeedSampleDataBody = {
  auctionId?: string;
  dealerId?: string;
  leaderBidderId?: string;
  leaderBidAmount?: number;
  autoBidBidderId?: string;
  maxBidAmount?: number;
  connectionId?: string;
};

export type ResetAuctionBody = {
  auctionId?: string;
  dealerId?: string;
  leaderBidderId?: string;
  leaderBidAmount?: number;
  autoBidBidderId?: string;
  maxBidAmount?: number;
  includeAutoBid?: boolean;
};

export type AuctionParams = {
  auctionId: string;
};

export type AutoBidParams = {
  auctionId: string;
  bidderId: string;
};

export type ConnectionParams = {
  connectionId: string;
};

export type WsConnectQuery = {
  connectionId?: string;
  token?: string;
};

// #endregion

// #region Runtime/context contracts

export type ConnectedSocketContext = {
  connectionId: string;
  bidderId: string;
  socket: WebSocket;
};

export type ServerDependencies = {
  auctionStateRepository: AuctionStateRepository;
  bidLogRepository: BidLogRepository;
  connectionRegistryRepository: ConnectionRegistryRepository;
  autoBidConfigRepository: AutoBidConfigRepository;
  authService: AuthService;
  authorizationService: AuthorizationService;
  subscriptionService: SubscriptionService;
  biddingService: BiddingService;
  autoBidService: AutoBidService;
  auctionLifecycleService: AuctionLifecycleService;
  socketHub: InMemorySocketHub;
};

// #endregion
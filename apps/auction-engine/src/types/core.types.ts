// #region Domain models

export type AuctionStatus = "OPEN" | "CLOSED";

export type AuctionState = {
  pk: string;
  sk: "STATE",
  auctionId: string;
  dealerId: string;
  status: AuctionStatus;
  leaderBidderId: string | null;
  leaderBidAmount: number | null;
  leaderTimestamp: number | null;
  prevLeaderBidderId: string | null;
  prevLeaderBidAmount: number | null;
  prevLeaderTimestamp: number | null;
  winnerBidderId: string | null;
  finalBid: number | null;
  seq: number;
  updatedAt: number;
};

export type BidLogEntry = {
  pk: string;
  sk: string;
  auctionId: string;
  bidderId: string;
  bidAmount: number;
  timestamp: number;
  resultValid: boolean;
  resultReason: string | null;
};

export type ConnectionRegistryItem = {
  pk: string;
  sk: "META";
  connectionId: string;
  bidderId: string;
  principalId: string
  // auctionSubscriptions: string[];
  // dealerSubscriptions: string[];
  connectedAt: number;
  lastSeenAt: number;
  ttl: number;
};

export type ConnectionSubscriptionItem = {
  pk: string;
  sk: string; // SUB#AUC#<auctionId> | SUB#DEALER#<dealerId>
  connectionId: string;
  principalId: string;
  ttl: number;
};

export type AutoBidConfigItem = {
  pk: string;
  sk: string;
  auctionId: string;
  bidderId: string;
  maxBidAmount: number;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
};

export type SubscriptionScope = {
  auctionIds: string[];
  dealerIds: string[];
};

// #endregion

// #region Server events

export type ConnectedEvent = {
  type: "connected";
  connectionId: string;
  bidderId: string;
  message: string;
};

export type SubscribedEvent = {
  type: "subscribed";
  auctionIds: string[];
  dealerIds: string[];
};

export type UnsubscribedEvent = {
  type: "unsubscribed";
  auctionIds: string[];
  dealerIds: string[];
};

export type SnapshotEvent = {
  type: "snapshot";
  auctionId: string;
  auction: AuctionState | null;
};

export type PongEvent = {
  type: "pong";
  timestamp: number;
};

export type BidAcceptedEvent = {
  type: "bidAccepted";
  auctionId: string;
  bidderId: string;
  bidAmount: number;
  timestamp: number;
  seq: number;
  source: "MANUAL" | "AUTO";
};

export type BidRejectedEvent = {
  type: "bidRejected";
  auctionId: string;
  bidderId: string;
  bidAmount: number;
  timestamp: number;
  reason: string;
  source: "MANUAL" | "AUTO";
};

export type LeaderChangedEvent = {
  type: "leaderChanged";
  auctionId: string;
  leaderBidderId: string;
  leaderBidAmount: number;
  leaderTimestamp: number;
  previousLeaderBidderId: string | null;
  previousLeaderBidAmount: number | null;
  previousLeaderTimestamp: number | null;
  seq: number;
  source: "MANUAL" | "AUTO";
};

export type MaxBidConfiguredEvent = {
  type: "maxBidConfigured";
  auctionId: string;
  bidderId: string;
  maxBidAmount: number;
  updatedAt: number;
};

export type MaxBidCanceledEvent = {
  type: "maxBidCanceled";
  auctionId: string;
  bidderId: string;
  updatedAt: number;
};

export type AuctionClosedEvent = {
  type: "auctionClosed";
  auctionId: string;
  winnerBidderId: string | null;
  finalBid: number | null;
  closedAt: number;
  seq: number;
};

export type AuctionOpenedEvent = {
  type: "auctionOpened";
  auctionId: string;
  dealerId: string;
  openedAt: number;
  seq: number;
};

export type ErrorEvent = {
  type: "error";
  code: string;
  message: string;
};

export type ServerEvent =
  | ConnectedEvent
  | SubscribedEvent
  | UnsubscribedEvent
  | SnapshotEvent
  | PongEvent
  | BidAcceptedEvent
  | BidRejectedEvent
  | LeaderChangedEvent
  | MaxBidConfiguredEvent
  | MaxBidCanceledEvent
  | AuctionClosedEvent
  | AuctionOpenedEvent
  | ErrorEvent;

// #endregion
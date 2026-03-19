import type { WIRE_VERSION } from "../utils/contracts.utils.js";
import { ErrorEvent } from "./core.types.js";
import { AuctionState, AuctionStatus } from "./core.types.js";

// #region Client command contracts

export type SubscribeCommandEnvelope = {
  action: "subscribe";
  data: {
    auctionId?: string;
    auctionIds?: string[];
    dealerId?: string;
    dealerIds?: string[];
  };
};

export type UnsubscribeCommandEnvelope = {
  action: "unsubscribe";
  data: {
    auctionId?: string;
    auctionIds?: string[];
    dealerId?: string;
    dealerIds?: string[];
  };
};

export type PingCommandEnvelope = {
  action: "ping";
};

export type PlaceBidCommandEnvelope = {
  action: "placeBid";
  data: {
    auctionId: string;
    bidAmount: number;
    timestamp: number;
    token?: string;
  };
};

export type SetMaxBidCommandEnvelope = {
  action: "setMaxBid";
  data: {
    auctionId: string;
    maxBidAmount: number;
    timestamp: number;
    token?: string;
  };
};

export type CancelMaxBidCommandEnvelope = {
  action: "cancelMaxBid";
  data: {
    auctionId: string;
    timestamp: number;
    token?: string;
  };
};

export type CloseAuctionCommandEnvelope = {
  action: "closeAuction";
  data: {
    auctionId: string;
  };
};

export type OpenAuctionCommandEnvelope = {
  action: "openAuction";
  data: {
    auctionId: string;
    dealerId?: string;
  };
};

export type ClientCommandEnvelope =
  | SubscribeCommandEnvelope
  | UnsubscribeCommandEnvelope
  | PingCommandEnvelope
  | PlaceBidCommandEnvelope
  | SetMaxBidCommandEnvelope
  | CancelMaxBidCommandEnvelope
  | CloseAuctionCommandEnvelope
  | OpenAuctionCommandEnvelope;

// #endregion

// #region Wire event contracts

export type WireEventSource = "MANUAL" | "AUTO_BID";

export type WireBaseEvent<TType extends string, TPayload> = {
  type: TType;
  version: typeof WIRE_VERSION;
  occurredAt: number;
  auctionId: string | null;
  dealerId: string | null;
  seq: number | null;
  payload: TPayload;
};

export type WireConnectedEvent = WireBaseEvent<
  "connected",
  {
    connectionId: string;
    bidderId: string;
    message: string;
  }
>;

export type WireSubscribedEvent = WireBaseEvent<
  "subscribed",
  {
    auctionIds: string[];
    dealerIds: string[];
  }
>;

export type WireUnsubscribedEvent = WireBaseEvent<
  "unsubscribed",
  {
    auctionIds: string[];
    dealerIds: string[];
  }
>;

export type WirePongEvent = WireBaseEvent<
  "pong",
  {
    timestamp: number;
  }
>;

export type WireSnapshotEvent = WireBaseEvent<
  "snapshot",
  {
    status: AuctionStatus | null;
    leader: {
      bidderId: string | null;
      bidAmount: number | null;
      timestamp: number | null;
    } | null;
    auction: AuctionState | null;
  }
>;

export type WireBidAcceptedEvent = WireBaseEvent<
  "bidAccepted",
  {
    bidderId: string;
    bidAmount: number;
    timestamp: number;
    source: WireEventSource;
  }
>;

export type WireBidRejectedEvent = WireBaseEvent<
  "bidRejected",
  {
    bidderId: string;
    bidAmount: number;
    timestamp: number;
    reason: string;
  }
>;

export type WireLeaderChangedEvent = WireBaseEvent<
  "leaderChanged",
  {
    leader: {
      bidderId: string;
      bidAmount: number;
      timestamp: number;
    };
    previousLeader: {
      bidderId: string | null;
      bidAmount: number | null;
      timestamp: number | null;
    };
    source: WireEventSource;
  }
>;

export type WireMaxBidConfiguredEvent = WireBaseEvent<
  "maxBidConfigured",
  {
    bidderId: string;
    maxBidAmount: number;
    updatedAt: number;
  }
>;

export type WireMaxBidCanceledEvent = WireBaseEvent<
  "maxBidCanceled",
  {
    bidderId: string;
    updatedAt: number;
  }
>;

export type WireAuctionClosedEvent = WireBaseEvent<
  "auctionClosed",
  {
    winner: {
      bidderId: string | null;
      finalBid: number | null;
      timestamp: number | null;
    };
  }
>;

export type WireServerEvent =
  | WireConnectedEvent
  | WireSubscribedEvent
  | WireUnsubscribedEvent
  | WirePongEvent
  | WireSnapshotEvent
  | WireBidAcceptedEvent
  | WireBidRejectedEvent
  | WireLeaderChangedEvent
  | WireMaxBidConfiguredEvent
  | WireMaxBidCanceledEvent
  | WireAuctionClosedEvent
  | ErrorEvent;

// #endregion
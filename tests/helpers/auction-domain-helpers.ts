import type { TestClient } from "./types";
import { send, waitForMessage } from "./websocket-test-client";

export async function subscribeAuction(client: TestClient, auctionId = "auc-1001"): Promise<void> {
  send(client, {
    action: "subscribe",
    data: {
      auctionId,
    },
  });

  await waitForMessage(
    client,
    (message) =>
      message.type === "subscribed" &&
      Array.isArray(message.auctionIds) &&
      message.auctionIds.includes(auctionId),
  );

  await waitForMessage(
    client,
    (message) => message.type === "snapshot" && message.auctionId === auctionId,
  );
}

export async function subscribeAuctions(client: TestClient, auctionIds: string[]): Promise<void> {
  send(client, {
    action: "subscribe",
    data: {
      auctionIds,
    },
  });

  await waitForMessage(
    client,
    (message) =>
      message.type === "subscribed" &&
      Array.isArray(message.auctionIds) &&
      auctionIds.every((auctionId) => message.auctionIds.includes(auctionId)),
  );

  for (const auctionId of auctionIds) {
    await waitForMessage(
      client,
      (message) => message.type === "snapshot" && message.auctionId === auctionId,
    );
  }
}

export async function subscribeDealer(client: TestClient, dealerId = "dealer-01"): Promise<void> {
  send(client, {
    action: "subscribe",
    data: {
      dealerId,
    },
  });

  await waitForMessage(
    client,
    (message) =>
      message.type === "subscribed" &&
      Array.isArray(message.dealerIds) &&
      message.dealerIds.includes(dealerId),
  );
}

export async function subscribeDealers(client: TestClient, dealerIds: string[]): Promise<void> {
  send(client, {
    action: "subscribe",
    data: {
      dealerIds,
    },
  });

  await waitForMessage(
    client,
    (message) =>
      message.type === "subscribed" &&
      Array.isArray(message.dealerIds) &&
      dealerIds.every((dealerId) => message.dealerIds.includes(dealerId)),
  );
}

export async function unsubscribeAuction(
  client: TestClient,
  auctionId = "auc-1001",
): Promise<void> {
  send(client, {
    action: "unsubscribe",
    data: {
      auctionId,
    },
  });

  await waitForMessage(
    client,
    (message) =>
      message.type === "unsubscribed" &&
      Array.isArray(message.auctionIds) &&
      message.auctionIds.includes(auctionId),
  );
}

export async function unsubscribeDealer(
  client: TestClient,
  dealerId = "dealer-01",
): Promise<void> {
  send(client, {
    action: "unsubscribe",
    data: {
      dealerId,
    },
  });

  await waitForMessage(
    client,
    (message) =>
      message.type === "unsubscribed" &&
      Array.isArray(message.dealerIds) &&
      message.dealerIds.includes(dealerId),
  );
}

export async function placeBid(params: {
  client: TestClient;
  auctionId?: string;
  bidAmount: number;
  timestamp?: number;
  tokenOverride?: string | undefined;
}): Promise<number> {
  const timestamp = params.timestamp ?? Date.now();

  send(params.client, {
    action: "placeBid",
    data: {
      auctionId: params.auctionId ?? "auc-1001",
      bidAmount: params.bidAmount,
      timestamp,
      token: params.tokenOverride ?? params.client.token,
    },
  });

  return timestamp;
}

export async function setMaxBid(
  client: TestClient,
  maxBidAmount: number,
  tokenOverride?: string | undefined,
): Promise<void> {
  send(client, {
    action: "setMaxBid",
    data: {
      auctionId: "auc-1001",
      maxBidAmount,
      timestamp: Date.now(),
      token: tokenOverride ?? client.token,
    },
  });
}

export async function cancelMaxBid(
  client: TestClient,
  tokenOverride?: string | undefined,
): Promise<void> {
  send(client, {
    action: "cancelMaxBid",
    data: {
      auctionId: "auc-1001",
      timestamp: Date.now(),
      token: tokenOverride ?? client.token,
    },
  });
}

export async function closeAuction(client: TestClient): Promise<void> {
  send(client, {
    action: "closeAuction",
    data: {
      auctionId: "auc-1001",
    },
  });
}

export async function openAuction(client: TestClient): Promise<void> {
  send(client, {
    action: "openAuction",
    data: {
      auctionId: "auc-1001",
      dealerId: "dealer-01",
    },
  });
}
import WebSocket from "ws";

import { issueTestToken } from "./auth-test-helpers";
import { WS_BASE_URL } from "./config";
import type { JsonValue, TestClient } from "./types";

const activeClients: TestClient[] = [];

function normalizeIncomingMessage(message: JsonValue): JsonValue {
  if (!message || typeof message !== "object") {
    return message;
  }

  if (!("payload" in message)) {
    return message;
  }

  const payload =
    message.payload && typeof message.payload === "object"
      ? (message.payload as Record<string, any>)
      : {};

  if (message.type === "connected") {
    return {
      ...message,
      connectionId: payload.connectionId,
      bidderId: payload.bidderId,
      message: payload.message,
    };
  }

  if (message.type === "subscribed" || message.type === "unsubscribed") {
    return {
      ...message,
      auctionIds: payload.auctionIds ?? [],
      dealerIds: payload.dealerIds ?? [],
    };
  }

  if (message.type === "pong") {
    return {
      ...message,
      timestamp: payload.timestamp,
    };
  }

  if (message.type === "snapshot") {
    return {
      ...message,
      auction: payload.auction ?? null,
      status: payload.status ?? null,
      leader: payload.leader ?? null,
    };
  }

  if (message.type === "bidAccepted") {
    return {
      ...message,
      bidderId: payload.bidderId,
      bidAmount: payload.bidAmount,
      timestamp: payload.timestamp,
      source: payload.source === "AUTO_BID" ? "AUTO" : payload.source,
    };
  }

  if (message.type === "bidRejected") {
    return {
      ...message,
      bidderId: payload.bidderId,
      bidAmount: payload.bidAmount,
      timestamp: payload.timestamp,
      reason: payload.reason,
    };
  }

  if (message.type === "leaderChanged") {
    return {
      ...message,
      leaderBidderId: payload.leader?.bidderId ?? null,
      leaderBidAmount: payload.leader?.bidAmount ?? null,
      leaderTimestamp: payload.leader?.timestamp ?? null,
      previousLeaderBidderId: payload.previousLeader?.bidderId ?? null,
      previousLeaderBidAmount: payload.previousLeader?.bidAmount ?? null,
      previousLeaderTimestamp: payload.previousLeader?.timestamp ?? null,
      source: payload.source === "AUTO_BID" ? "AUTO" : payload.source,
    };
  }

  if (message.type === "maxBidConfigured") {
    return {
      ...message,
      bidderId: payload.bidderId,
      maxBidAmount: payload.maxBidAmount,
      updatedAt: payload.updatedAt,
    };
  }

  if (message.type === "maxBidCanceled") {
    return {
      ...message,
      bidderId: payload.bidderId,
      updatedAt: payload.updatedAt,
    };
  }

  if (message.type === "auctionClosed") {
    return {
      ...message,
      winnerBidderId: payload.winner?.bidderId ?? null,
      finalBid: payload.winner?.finalBid ?? null,
      winnerTimestamp: payload.winner?.timestamp ?? null,
    };
  }

  return message;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function createClient(
  connectionId: string,
  bidderId: string,
  auth?: {
    dealerIds?: string[];
    auctionIds?: string[];
    scopes?: string[];
    token?: string;
  },
): Promise<TestClient> {
  const token =
    auth?.token ??
    (await issueTestToken({
      bidderId,
      dealerIds: auth?.dealerIds ?? ["dealer-01", "dealer-02"],
      auctionIds: auth?.auctionIds ?? [],
      scopes: auth?.scopes ?? ["auction:bid"],
    }));

  const socket = new WebSocket(
    `${WS_BASE_URL}?connectionId=${encodeURIComponent(connectionId)}&token=${encodeURIComponent(
      token,
    )}`,
  );

  const client: TestClient = {
    socket,
    messages: [],
    connectionId,
    bidderId,
    token,
  };

  activeClients.push(client);

  socket.on("message", (raw) => {
    try {
      const parsed = JSON.parse(raw.toString());
      client.messages.push(normalizeIncomingMessage(parsed));
    } catch {
      client.messages.push({ type: "invalid-json", raw: raw.toString() });
    }
  });

  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", (error) => reject(error));
  });

  await waitForMessage(client, (message) => message.type === "connected");

  return client;
}

export async function connectExpectError(params: {
  connectionId: string;
  token?: string;
}): Promise<{ socket: WebSocket; messages: JsonValue[] }> {
  const messages: JsonValue[] = [];
  const url =
    params.token === undefined
      ? `${WS_BASE_URL}?connectionId=${encodeURIComponent(params.connectionId)}`
      : `${WS_BASE_URL}?connectionId=${encodeURIComponent(params.connectionId)}&token=${encodeURIComponent(
          params.token,
        )}`;

  const socket = new WebSocket(url);

  socket.on("message", (raw) => {
    try {
      messages.push(JSON.parse(raw.toString()));
    } catch {
      messages.push({ type: "invalid-json", raw: raw.toString() });
    }
  });

  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", (error) => reject(error));
  });

  const startedAt = Date.now();

  while (Date.now() - startedAt < 4000) {
    const found = messages.find(
      (message) => message.type === "error" || message.code === "TOKEN_INVALID",
    );

    if (found) {
      return {
        socket,
        messages,
      };
    }

    await sleep(25);
  }

  throw new Error(
    `Timed out waiting for connect error. Messages: ${JSON.stringify(messages, null, 2)}`,
  );
}

export async function closeClient(client: TestClient): Promise<void> {
  if (client.socket.readyState === WebSocket.CLOSED) {
    return;
  }

  await new Promise<void>((resolve) => {
    client.socket.once("close", () => resolve());
    client.socket.close();
  });
}

export async function closeAllActiveClients(): Promise<void> {
  while (activeClients.length) {
    const client = activeClients.pop();

    if (client) {
      await closeClient(client);
    }
  }
}

export function clearMessages(client: TestClient): void {
  client.messages.length = 0;
}

export function send(client: TestClient, payload: JsonValue): void {
  client.socket.send(JSON.stringify(payload));
}

export async function waitForMessage(
  client: TestClient,
  predicate: (message: JsonValue) => boolean,
  timeoutMs = 4000,
): Promise<JsonValue> {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const index = client.messages.findIndex(predicate);

    if (index >= 0) {
      const [message] = client.messages.splice(index, 1);
      return message;
    }

    await sleep(25);
  }

  throw new Error(
    `Timed out waiting for message. Received messages:\n${JSON.stringify(client.messages, null, 2)}`,
  );
}

export async function expectNoMessage(
  client: TestClient,
  predicate: (message: JsonValue) => boolean,
  timeoutMs = 800,
): Promise<void> {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const found = client.messages.find(predicate);

    if (found) {
      throw new Error(`Unexpected message found:\n${JSON.stringify(found, null, 2)}`);
    }

    await sleep(25);
  }
}
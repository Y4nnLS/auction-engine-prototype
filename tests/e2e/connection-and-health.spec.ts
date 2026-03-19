import { describe, expect, test } from "vitest";

import { fetchJson } from "../helpers/debug-api-helpers";
import { registerAuctionEngineSuiteHooks } from "../helpers/auction-engine-test-setup";
import {
  clearMessages,
  connectExpectError,
  createClient,
  send,
  waitForMessage,
} from "../helpers/websocket-test-client";

describe.sequential("Auction Engine | Connection and health", () => {
  registerAuctionEngineSuiteHooks({ checkHealth: true });

  test("ping returns pong", async () => {
    const bidderA = await createClient("conn-test-01", "u_bidder_1");

    clearMessages(bidderA);

    send(bidderA, {
      action: "ping",
    });

    const pong = await waitForMessage(
      bidderA,
      (message) => message.type === "pong",
    );

    expect(pong.type).toBe("pong");
  });

  test("health/dynamodb returns expected tables", async () => {
    const result = await fetchJson<{ service: string; dynamodb: string; tables: string[] }>(
      "/health/dynamodb",
    );

    expect(result.dynamodb).toBe("ok");
    expect(result.tables).toContain("AuctionStateTable");
    expect(result.tables).toContain("BidLogTable");
    expect(result.tables).toContain("ConnectionRegistryTable");
    expect(result.tables).toContain("AutoBidConfigTable");
  });

  test("connect rejects missing token", async () => {
    const result = await connectExpectError({
      connectionId: "conn-test-sec-01",
    });

    expect(result.messages[0]?.code).toBe("MISSING_CONNECTION_CONTEXT");

    result.socket.close();
  });

  test("connect rejects invalid token", async () => {
    const result = await connectExpectError({
      connectionId: "conn-test-sec-02",
      token: "Bearer invalid-token",
    });

    const errorMessage = result.messages.find((message) => message.type === "error");

    expect(errorMessage?.code).toBe("TOKEN_INVALID");

    result.socket.close();
  });
});
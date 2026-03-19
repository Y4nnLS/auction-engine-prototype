import { describe, expect, test } from "vitest";

import {
  cancelMaxBid,
  placeBid,
  setMaxBid,
  subscribeAuction,
} from "../helpers/auction-domain-helpers";
import { registerAuctionEngineSuiteHooks } from "../helpers/auction-engine-test-setup";
import { issueTestToken } from "../helpers/auth-test-helpers";
import {
  clearMessages,
  createClient,
  send,
  waitForMessage,
} from "../helpers/websocket-test-client";

describe.sequential("Auction Engine | Authorization and security", () => {
  registerAuctionEngineSuiteHooks();

  test("placeBid rejects missing token", async () => {
    const bidderA = await createClient("conn-test-sec-03", "u_bidder_1");

    await subscribeAuction(bidderA, "auc-1001");
    clearMessages(bidderA);

    send(bidderA, {
      action: "placeBid",
      data: {
        auctionId: "auc-1001",
        bidAmount: 10100,
        timestamp: Date.now(),
      },
    });

    const rejected = await waitForMessage(
      bidderA,
      (message) =>
        message.type === "error" && message.code === "TOKEN_INVALID",
    );

    expect(rejected.code).toBe("TOKEN_INVALID");
  });

  test("placeBid rejects token with different identity than connected bidder", async () => {
    const bidderA = await createClient("conn-test-sec-04", "u_bidder_1");
    const tokenForBidderB = await issueTestToken({
      bidderId: "u_bidder_2",
      dealerIds: ["dealer-01"],
    });

    await subscribeAuction(bidderA, "auc-1001");
    clearMessages(bidderA);

    await placeBid({
      client: bidderA,
      bidAmount: 10100,
      tokenOverride: tokenForBidderB,
    });

    const rejected = await waitForMessage(
      bidderA,
      (message) =>
        message.type === "error" && message.code === "NOT_AUTHORIZED",
    );

    expect(rejected.code).toBe("NOT_AUTHORIZED");
    expect(rejected.message).toContain("Token identity");
  });

  test("placeBid rejects user without authorization for auction/dealer", async () => {
    const unauthorizedClient = await createClient("conn-test-sec-05", "u_bidder_9", {
      dealerIds: ["dealer-99"],
      auctionIds: [],
      scopes: ["auction:bid"],
    });

    await subscribeAuction(unauthorizedClient, "auc-1001");
    clearMessages(unauthorizedClient);

    await placeBid({
      client: unauthorizedClient,
      bidAmount: 10100,
    });

    const rejected = await waitForMessage(
      unauthorizedClient,
      (message) =>
        message.type === "error" && message.code === "NOT_AUTHORIZED",
    );

    expect(rejected.code).toBe("NOT_AUTHORIZED");
  });

  test("setMaxBid rejects invalid token", async () => {
    const bidderA = await createClient("conn-test-sec-06", "u_bidder_1");

    await subscribeAuction(bidderA, "auc-1001");
    clearMessages(bidderA);

    await setMaxBid(bidderA, 15000, "Bearer invalid-token");

    const rejected = await waitForMessage(
      bidderA,
      (message) =>
        message.type === "error" && message.code === "TOKEN_INVALID",
    );

    expect(rejected.code).toBe("TOKEN_INVALID");
  });

  test("cancelMaxBid rejects invalid token", async () => {
    const bidderA = await createClient("conn-test-sec-07", "u_bidder_1");

    await subscribeAuction(bidderA, "auc-1001");
    clearMessages(bidderA);

    await cancelMaxBid(bidderA, "Bearer invalid-token");

    const rejected = await waitForMessage(
      bidderA,
      (message) =>
        message.type === "error" && message.code === "TOKEN_INVALID",
    );

    expect(rejected.code).toBe("TOKEN_INVALID");
  });
});
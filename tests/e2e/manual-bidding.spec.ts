import { describe, expect, test } from "vitest";

import { placeBid, subscribeAuction } from "../helpers/auction-domain-helpers";
import { registerAuctionEngineSuiteHooks } from "../helpers/auction-engine-test-setup";
import { getAuctionState } from "../helpers/debug-api-helpers";
import {
  clearMessages,
  createClient,
  waitForMessage,
} from "../helpers/websocket-test-client";

describe.sequential("Auction Engine | Manual bidding", () => {
  registerAuctionEngineSuiteHooks();

  test("valid manual bids update previousLeader fields", async () => {
    const bidderA = await createClient("conn-test-06a", "u_bidder_1");
    const bidderB = await createClient("conn-test-06b", "u_bidder_2");

    await subscribeAuction(bidderA, "auc-1001");
    await subscribeAuction(bidderB, "auc-1001");

    clearMessages(bidderA);
    clearMessages(bidderB);

    await placeBid({
      client: bidderB,
      bidAmount: 10100,
    });

    await waitForMessage(
      bidderA,
      (message) =>
        message.type === "bidAccepted" &&
        message.bidderId === "u_bidder_2" &&
        message.bidAmount === 10100,
    );

    clearMessages(bidderA);
    clearMessages(bidderB);

    await placeBid({
      client: bidderA,
      bidAmount: 10200,
    });

    const leaderChanged = await waitForMessage(
      bidderA,
      (message) =>
        message.type === "leaderChanged" &&
        message.leaderBidderId === "u_bidder_1" &&
        message.leaderBidAmount === 10200,
    );

    expect(leaderChanged.previousLeaderBidderId).toBe("u_bidder_2");
    expect(leaderChanged.previousLeaderBidAmount).toBe(10100);

    const state = await getAuctionState();
    expect(state.item.prevLeaderBidderId).toBe("u_bidder_2");
    expect(state.item.prevLeaderBidAmount).toBe(10100);
  });

  test("invalid increment is rejected", async () => {
    const bidderB = await createClient("conn-test-07", "u_bidder_2");

    await subscribeAuction(bidderB, "auc-1001");
    clearMessages(bidderB);

    await placeBid({
      client: bidderB,
      bidAmount: 10050,
    });

    const rejected = await waitForMessage(
      bidderB,
      (message) =>
        message.type === "bidRejected" &&
        message.reason === "MIN_INCREMENT_NOT_REACHED",
    );

    expect(rejected.bidAmount).toBe(10050);

    const state = await getAuctionState();
    expect(state.item.leaderBidAmount).toBe(10000);
  });

  test("seq increases only when state changes and stays the same on rejected bid", async () => {
    const bidderA = await createClient("conn-test-17a", "u_bidder_1");
    const bidderB = await createClient("conn-test-17b", "u_bidder_2");

    await subscribeAuction(bidderA, "auc-1001");
    await subscribeAuction(bidderB, "auc-1001");

    clearMessages(bidderA);
    clearMessages(bidderB);

    const initialState = await getAuctionState();

    await placeBid({
      client: bidderB,
      bidAmount: 10100,
    });

    await waitForMessage(
      bidderA,
      (message) =>
        message.type === "bidAccepted" &&
        message.bidderId === "u_bidder_2" &&
        message.bidAmount === 10100,
    );

    const stateAfterAccepted = await getAuctionState();

    expect(stateAfterAccepted.item.seq).toBe(initialState.item.seq + 1);
    expect(stateAfterAccepted.item.leaderBidderId).toBe("u_bidder_2");
    expect(stateAfterAccepted.item.leaderBidAmount).toBe(10100);

    clearMessages(bidderA);
    clearMessages(bidderB);

    await placeBid({
      client: bidderA,
      bidAmount: 10150,
    });

    await waitForMessage(
      bidderA,
      (message) =>
        message.type === "bidRejected" &&
        message.reason === "MIN_INCREMENT_NOT_REACHED",
    );

    const stateAfterRejected = await getAuctionState();

    expect(stateAfterRejected.item.seq).toBe(stateAfterAccepted.item.seq);
    expect(stateAfterRejected.item.leaderBidderId).toBe("u_bidder_2");
    expect(stateAfterRejected.item.leaderBidAmount).toBe(10100);
  });
});
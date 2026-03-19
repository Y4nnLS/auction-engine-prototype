import { describe, expect, test } from "vitest";

import {
  cancelMaxBid,
  placeBid,
  setMaxBid,
  subscribeAuction,
} from "../helpers/auction-domain-helpers";
import { registerAuctionEngineSuiteHooks } from "../helpers/auction-engine-test-setup";
import { getAuctionState, getAutoBids } from "../helpers/debug-api-helpers";
import {
  clearMessages,
  createClient,
  expectNoMessage,
  sleep,
  waitForMessage,
} from "../helpers/websocket-test-client";

describe.sequential("Auction Engine | Auto bid", () => {
  registerAuctionEngineSuiteHooks();

  test("setMaxBid can be updated and canceled", async () => {
    const bidderA = await createClient("conn-test-10", "u_bidder_1");

    await subscribeAuction(bidderA, "auc-1001");
    clearMessages(bidderA);

    await setMaxBid(bidderA, 15000);

    const maxBidConfigured1 = await waitForMessage(
      bidderA,
      (message) =>
        message.type === "maxBidConfigured" &&
        message.bidderId === "u_bidder_1" &&
        message.maxBidAmount === 15000,
    );

    expect(maxBidConfigured1.maxBidAmount).toBe(15000);

    await setMaxBid(bidderA, 17000);

    const maxBidConfigured2 = await waitForMessage(
      bidderA,
      (message) =>
        message.type === "maxBidConfigured" &&
        message.bidderId === "u_bidder_1" &&
        message.maxBidAmount === 17000,
    );

    expect(maxBidConfigured2.maxBidAmount).toBe(17000);

    await cancelMaxBid(bidderA);

    const canceled = await waitForMessage(
      bidderA,
      (message) =>
        message.type === "maxBidCanceled" && message.bidderId === "u_bidder_1",
    );

    expect(canceled.bidderId).toBe("u_bidder_1");

    const autoBids = await getAutoBids();
    const item = autoBids.items.find((entry) => entry.bidderId === "u_bidder_1");

    expect(item).toBeTruthy();
    expect(item.isActive).toBe(false);
    expect(item.maxBidAmount).toBe(17000);
  });

  test("auto-bid reacts to manual bid", async () => {
    const bidderA = await createClient("conn-test-11a", "u_bidder_1");
    const bidderB = await createClient("conn-test-11b", "u_bidder_2");

    await subscribeAuction(bidderA, "auc-1001");
    await subscribeAuction(bidderB, "auc-1001");

    clearMessages(bidderA);
    clearMessages(bidderB);

    await setMaxBid(bidderA, 12000);
    await waitForMessage(
      bidderA,
      (message) =>
        message.type === "maxBidConfigured" && message.maxBidAmount === 12000,
    );

    clearMessages(bidderA);
    clearMessages(bidderB);

    await placeBid({
      client: bidderB,
      bidAmount: 10100,
    });

    const autoAccepted = await waitForMessage(
      bidderA,
      (message) =>
        message.type === "bidAccepted" &&
        message.source === "AUTO" &&
        message.bidderId === "u_bidder_1" &&
        message.bidAmount === 10200,
      6000,
    );

    expect(autoAccepted.bidAmount).toBe(10200);

    const state = await getAuctionState();
    expect(state.item.leaderBidderId).toBe("u_bidder_1");
    expect(state.item.leaderBidAmount).toBe(10200);
  });

  test("two auto-bids compete until one ceiling wins", async () => {
    const bidderA = await createClient("conn-test-12a", "u_bidder_1");
    const bidderB = await createClient("conn-test-12b", "u_bidder_2");

    await subscribeAuction(bidderA, "auc-1001");
    await subscribeAuction(bidderB, "auc-1001");

    clearMessages(bidderA);
    clearMessages(bidderB);

    await setMaxBid(bidderA, 12500);
    await waitForMessage(
      bidderA,
      (message) =>
        message.type === "maxBidConfigured" &&
        message.bidderId === "u_bidder_1" &&
        message.maxBidAmount === 12500,
    );

    await setMaxBid(bidderB, 13000);
    await waitForMessage(
      bidderB,
      (message) =>
        message.type === "maxBidConfigured" &&
        message.bidderId === "u_bidder_2" &&
        message.maxBidAmount === 13000,
    );

    const startedAt = Date.now();
    let finalState: { auctionId: string; item: any } | null = null;

    while (Date.now() - startedAt < 8000) {
      const state = await getAuctionState();

      if (state.item.leaderBidderId === "u_bidder_2") {
        finalState = state;
        break;
      }

      await sleep(100);
    }

    if (!finalState) {
      throw new Error("Timed out waiting for auto-bid competition to stabilize");
    }

    expect(finalState.item.leaderBidderId).toBe("u_bidder_2");
  });

  test("auto-bid does not exceed configured ceiling", async () => {
    const bidderA = await createClient("conn-test-22a", "u_bidder_1");
    const bidderB = await createClient("conn-test-22b", "u_bidder_2");

    await subscribeAuction(bidderA, "auc-1001");
    await subscribeAuction(bidderB, "auc-1001");

    clearMessages(bidderA);
    clearMessages(bidderB);

    await setMaxBid(bidderA, 12000);

    await waitForMessage(
      bidderA,
      (message) =>
        message.type === "maxBidConfigured" &&
        message.bidderId === "u_bidder_1" &&
        message.maxBidAmount === 12000,
    );

    clearMessages(bidderA);
    clearMessages(bidderB);

    await placeBid({
      client: bidderB,
      bidAmount: 12000,
    });

    await waitForMessage(
      bidderA,
      (message) =>
        message.type === "bidAccepted" &&
        message.bidderId === "u_bidder_2" &&
        message.bidAmount === 12000,
    );

    await waitForMessage(
      bidderA,
      (message) =>
        message.type === "leaderChanged" &&
        message.leaderBidderId === "u_bidder_2" &&
        message.leaderBidAmount === 12000,
    );

    await expectNoMessage(
      bidderA,
      (message) =>
        message.type === "bidAccepted" &&
        message.source === "AUTO" &&
        message.bidderId === "u_bidder_1",
      1200,
    );

    const state = await getAuctionState();

    expect(state.item.leaderBidderId).toBe("u_bidder_2");
    expect(state.item.leaderBidAmount).toBe(12000);
  });
});
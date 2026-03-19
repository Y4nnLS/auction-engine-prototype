import { describe, expect, test } from "vitest";

import {
  placeBid,
  subscribeAuction,
  subscribeAuctions,
  subscribeDealer,
  subscribeDealers,
  unsubscribeAuction,
  unsubscribeDealer,
} from "../helpers/auction-domain-helpers";
import { registerAuctionEngineSuiteHooks } from "../helpers/auction-engine-test-setup";
import { getAuctionState, getConnection } from "../helpers/debug-api-helpers";
import {
  clearMessages,
  closeClient,
  createClient,
  expectNoMessage,
  send,
  waitForMessage,
} from "../helpers/websocket-test-client";

describe.sequential("Auction Engine | Subscriptions", () => {
  registerAuctionEngineSuiteHooks();

  test("subscribe by auction returns subscribed + snapshot", async () => {
    const client = await createClient("conn-test-02", "u_bidder_1");

    await subscribeAuction(client, "auc-1001");

    const connection = await getConnection("conn-test-02");
    expect(connection.item.auctionSubscriptions).toContain("auc-1001");
  });

  test("subscribe by auctions[] and dealerIds[] updates connection registry", async () => {
    const client = await createClient("conn-test-03", "u_bidder_1");

    await subscribeAuctions(client, ["auc-1001", "auc-1002"]);
    await subscribeDealers(client, ["dealer-01", "dealer-02"]);

    const connection = await getConnection("conn-test-03");

    expect(connection.item.auctionSubscriptions).toEqual(
      expect.arrayContaining(["auc-1001", "auc-1002"]),
    );
    expect(connection.item.dealerSubscriptions).toEqual(
      expect.arrayContaining(["dealer-01", "dealer-02"]),
    );
  });

  test("dealer subscriber receives bid events from auction under same dealer", async () => {
    const bidderA = await createClient("conn-test-04a", "u_bidder_1");
    const bidderB = await createClient("conn-test-04b", "u_bidder_2");

    await subscribeAuction(bidderA, "auc-1001");
    await subscribeDealer(bidderB, "dealer-01");

    clearMessages(bidderA);
    clearMessages(bidderB);

    await placeBid({
      client: bidderA,
      bidAmount: 10100,
    });

    const acceptedOnDealerSubscriber = await waitForMessage(
      bidderB,
      (message) =>
        message.type === "bidAccepted" &&
        message.bidderId === "u_bidder_1" &&
        message.bidAmount === 10100,
    );

    expect(acceptedOnDealerSubscriber.source).toBe("MANUAL");
  });

  test("unsubscribe by dealer stops future notifications", async () => {
    const bidderA = await createClient("conn-test-05a", "u_bidder_1");
    const bidderB = await createClient("conn-test-05b", "u_bidder_2");

    await subscribeAuction(bidderA, "auc-1001");
    await subscribeDealer(bidderB, "dealer-01");
    await unsubscribeDealer(bidderB, "dealer-01");

    clearMessages(bidderA);
    clearMessages(bidderB);

    await placeBid({
      client: bidderA,
      bidAmount: 10100,
    });

    await waitForMessage(
      bidderA,
      (message) => message.type === "bidAccepted" && message.bidAmount === 10100,
    );

    await expectNoMessage(
      bidderB,
      (message) => message.type === "bidAccepted" || message.type === "leaderChanged",
    );
  });

  test("all auction subscribers receive bid updates from the same auction", async () => {
    const bidderA = await createClient("conn-test-14a", "u_bidder_1");
    const bidderB = await createClient("conn-test-14b", "u_bidder_2");
    const bidderC = await createClient("conn-test-14c", "u_bidder_3");

    await subscribeAuction(bidderA, "auc-1001");
    await subscribeAuction(bidderB, "auc-1001");
    await subscribeAuction(bidderC, "auc-1001");

    clearMessages(bidderA);
    clearMessages(bidderB);
    clearMessages(bidderC);

    await placeBid({
      client: bidderA,
      bidAmount: 10100,
    });

    await waitForMessage(
      bidderA,
      (message) =>
        message.type === "bidAccepted" &&
        message.auctionId === "auc-1001" &&
        message.bidAmount === 10100,
    );

    await waitForMessage(
      bidderB,
      (message) =>
        message.type === "bidAccepted" &&
        message.auctionId === "auc-1001" &&
        message.bidAmount === 10100,
    );

    await waitForMessage(
      bidderC,
      (message) =>
        message.type === "bidAccepted" &&
        message.auctionId === "auc-1001" &&
        message.bidAmount === 10100,
    );
  });

  test("all dealer subscribers receive updates from an auction under the dealer", async () => {
    const bidderA = await createClient("conn-test-15a", "u_bidder_1");
    const watcherB = await createClient("conn-test-15b", "u_bidder_2");
    const watcherC = await createClient("conn-test-15c", "u_bidder_3");

    await subscribeAuction(bidderA, "auc-1001");
    await subscribeDealer(watcherB, "dealer-01");
    await subscribeDealer(watcherC, "dealer-01");

    clearMessages(bidderA);
    clearMessages(watcherB);
    clearMessages(watcherC);

    await placeBid({
      client: bidderA,
      bidAmount: 10100,
    });

    await waitForMessage(
      watcherB,
      (message) =>
        message.type === "bidAccepted" &&
        message.auctionId === "auc-1001" &&
        message.bidAmount === 10100,
    );

    await waitForMessage(
      watcherC,
      (message) =>
        message.type === "bidAccepted" &&
        message.auctionId === "auc-1001" &&
        message.bidAmount === 10100,
    );
  });

  test("unsubscribe by auction stops future notifications", async () => {
    const bidderA = await createClient("conn-test-16a", "u_bidder_1");
    const bidderB = await createClient("conn-test-16b", "u_bidder_2");

    await subscribeAuction(bidderA, "auc-1001");
    await subscribeAuction(bidderB, "auc-1001");
    await unsubscribeAuction(bidderB, "auc-1001");

    clearMessages(bidderA);
    clearMessages(bidderB);

    await placeBid({
      client: bidderA,
      bidAmount: 10100,
    });

    await waitForMessage(
      bidderA,
      (message) =>
        message.type === "bidAccepted" &&
        message.bidderId === "u_bidder_1" &&
        message.bidAmount === 10100,
    );

    await expectNoMessage(
      bidderB,
      (message) =>
        message.type === "bidAccepted" || message.type === "leaderChanged",
    );
  });

  test("all auction subscribers receive bidAccepted and leaderChanged from the same auction", async () => {
    const watcherA = await createClient("conn-test-19a", "u_bidder_1");
    const bidderB = await createClient("conn-test-19b", "u_bidder_2");
    const watcherC = await createClient("conn-test-19c", "u_bidder_3");

    await subscribeAuction(watcherA, "auc-1001");
    await subscribeAuction(bidderB, "auc-1001");
    await subscribeAuction(watcherC, "auc-1001");

    clearMessages(watcherA);
    clearMessages(bidderB);
    clearMessages(watcherC);

    await placeBid({
      client: bidderB,
      bidAmount: 10100,
    });

    await waitForMessage(
      watcherA,
      (message) =>
        message.type === "bidAccepted" &&
        message.bidderId === "u_bidder_2" &&
        message.bidAmount === 10100,
    );

    await waitForMessage(
      bidderB,
      (message) =>
        message.type === "bidAccepted" &&
        message.bidderId === "u_bidder_2" &&
        message.bidAmount === 10100,
    );

    await waitForMessage(
      watcherC,
      (message) =>
        message.type === "bidAccepted" &&
        message.bidderId === "u_bidder_2" &&
        message.bidAmount === 10100,
    );

    await waitForMessage(
      watcherA,
      (message) =>
        message.type === "leaderChanged" &&
        message.leaderBidderId === "u_bidder_2" &&
        message.leaderBidAmount === 10100,
    );

    await waitForMessage(
      bidderB,
      (message) =>
        message.type === "leaderChanged" &&
        message.leaderBidderId === "u_bidder_2" &&
        message.leaderBidAmount === 10100,
    );

    await waitForMessage(
      watcherC,
      (message) =>
        message.type === "leaderChanged" &&
        message.leaderBidderId === "u_bidder_2" &&
        message.leaderBidAmount === 10100,
    );
  });

  test("reconnect + subscribe returns the latest snapshot", async () => {
    const bidderA = await createClient("conn-test-20a", "u_bidder_1");
    const bidderB = await createClient("conn-test-20b", "u_bidder_2");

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

    await closeClient(bidderA);

    const bidderAReconnected = await createClient("conn-test-20a-reconnected", "u_bidder_1");
    clearMessages(bidderAReconnected);

    send(bidderAReconnected, {
      action: "subscribe",
      data: {
        auctionId: "auc-1001",
      },
    });

    await waitForMessage(
      bidderAReconnected,
      (message) =>
        message.type === "subscribed" &&
        Array.isArray(message.auctionIds) &&
        message.auctionIds.includes("auc-1001"),
    );

    const snapshot = await waitForMessage(
      bidderAReconnected,
      (message) => message.type === "snapshot" && message.auctionId === "auc-1001",
    );

    const snapshotAuction = snapshot.auction ?? snapshot.payload?.auction ?? snapshot.payload;

    expect(snapshotAuction).toBeTruthy();
    expect(snapshotAuction.leaderBidderId).toBe("u_bidder_2");
    expect(snapshotAuction.leaderBidAmount).toBe(10100);

    const state = await getAuctionState();
    expect(snapshotAuction.seq).toBe(state.item.seq);
    expect(snapshotAuction.leaderBidderId).toBe(state.item.leaderBidderId);
    expect(snapshotAuction.leaderBidAmount).toBe(state.item.leaderBidAmount);
  });
});
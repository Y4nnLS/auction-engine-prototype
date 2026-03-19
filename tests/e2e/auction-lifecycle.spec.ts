import { describe, expect, test } from "vitest";

import {
  closeAuction,
  openAuction,
  placeBid,
  subscribeAuction,
} from "../helpers/auction-domain-helpers";
import { registerAuctionEngineSuiteHooks } from "../helpers/auction-engine-test-setup";
import { getAuctionState } from "../helpers/debug-api-helpers";
import {
  clearMessages,
  createClient,
  waitForMessage,
} from "../helpers/websocket-test-client";

describe.sequential("Auction Engine | Auction lifecycle", () => {
  registerAuctionEngineSuiteHooks();

  test("closeAuction rejects new bids and openAuction reopens", async () => {
    const bidderA = await createClient("conn-test-13", "u_bidder_1");

    await subscribeAuction(bidderA, "auc-1001");
    clearMessages(bidderA);

    await closeAuction(bidderA);

    const closed = await waitForMessage(
      bidderA,
      (message) => message.type === "auctionClosed",
    );

    expect(closed.finalBid).toBe(10000);

    await placeBid({
      client: bidderA,
      bidAmount: 10100,
    });

    const rejectedAfterClose = await waitForMessage(
      bidderA,
      (message) =>
        message.type === "bidRejected" &&
        message.reason === "AUCTION_CLOSED",
    );

    expect(rejectedAfterClose.reason).toBe("AUCTION_CLOSED");

    await openAuction(bidderA);

    const reopenedSnapshot = await waitForMessage(
      bidderA,
      (message) =>
        message.type === "snapshot" &&
        message.auctionId === "auc-1001" &&
        message.status === "OPEN",
    );

    expect(reopenedSnapshot.auctionId).toBe("auc-1001");
    expect(reopenedSnapshot.status).toBe("OPEN");
    expect(reopenedSnapshot.auction?.status).toBe("OPEN");

    const state = await getAuctionState();
    expect(state.item.status).toBe("OPEN");
  });

  test("closeAuction persists winnerBidderId and finalBid in auction state", async () => {
    const bidderA = await createClient("conn-test-21a", "u_bidder_1");
    const bidderB = await createClient("conn-test-21b", "u_bidder_2");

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

    await closeAuction(bidderA);

    await waitForMessage(
      bidderA,
      (message) => message.type === "auctionClosed",
    );

    const state = await getAuctionState();

    expect(state.item.status).toBe("CLOSED");
    expect(state.item.winnerBidderId).toBe("u_bidder_2");
    expect(state.item.finalBid).toBe(10100);
  });
});
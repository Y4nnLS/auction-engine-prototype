import { describe, expect, test } from "vitest";

import { placeBid, subscribeAuction } from "../helpers/auction-domain-helpers";
import { registerAuctionEngineSuiteHooks } from "../helpers/auction-engine-test-setup";
import { getAuctionState, getBidLog } from "../helpers/debug-api-helpers";
import {
  clearMessages,
  createClient,
  send,
  sleep,
  waitForMessage,
} from "../helpers/websocket-test-client";

describe.sequential("Auction Engine | Concurrency and idempotency", () => {
  registerAuctionEngineSuiteHooks();

  test("same-value race accepts only one and rejects the other", async () => {
    const bidderA = await createClient("conn-test-08a", "u_bidder_1");
    const bidderB = await createClient("conn-test-08b", "u_bidder_2");

    await subscribeAuction(bidderA, "auc-1001");
    await subscribeAuction(bidderB, "auc-1001");

    clearMessages(bidderA);
    clearMessages(bidderB);

    const tsBase = Date.now();

    send(bidderA, {
      action: "placeBid",
      data: {
        auctionId: "auc-1001",
        bidAmount: 10100,
        timestamp: tsBase,
        token: bidderA.token,
      },
    });

    send(bidderB, {
      action: "placeBid",
      data: {
        auctionId: "auc-1001",
        bidAmount: 10100,
        timestamp: tsBase + 1,
        token: bidderB.token,
      },
    });

    const startedAt = Date.now();
    let bidLog: { auctionId: string; items: any[] } | null = null;

    while (Date.now() - startedAt < 5000) {
      const current = await getBidLog();
      const matching = current.items.filter((item) => item.bidAmount === 10100);

      if (matching.length >= 2) {
        bidLog = current;
        break;
      }

      await sleep(50);
    }

    if (!bidLog) {
      throw new Error("Timed out waiting for bid log race results");
    }

    const matching = bidLog.items.filter((item) => item.bidAmount === 10100);
    const validCount = matching.filter((item) => item.resultValid).length;
    const invalidCount = matching.filter((item) => item.resultValid === false).length;

    expect(validCount).toBe(1);
    expect(invalidCount).toBe(1);
  });

  test("replay with same timestamp is idempotent", async () => {
    const bidderA = await createClient("conn-test-09", "u_bidder_1");

    await subscribeAuction(bidderA, "auc-1001");
    clearMessages(bidderA);

    const fixedTimestamp = Date.now();

    await placeBid({
      client: bidderA,
      bidAmount: 10100,
      timestamp: fixedTimestamp,
    });

    await waitForMessage(
      bidderA,
      (message) => message.type === "bidAccepted" && message.bidAmount === 10100,
    );

    const stateAfterFirst = await getAuctionState();
    const bidLogAfterFirst = await getBidLog();

    await placeBid({
      client: bidderA,
      bidAmount: 10100,
      timestamp: fixedTimestamp,
    });

    await waitForMessage(
      bidderA,
      (message) => message.type === "bidAccepted" && message.bidAmount === 10100,
    );

    const stateAfterSecond = await getAuctionState();
    const bidLogAfterSecond = await getBidLog();

    expect(stateAfterSecond.item.seq).toBe(stateAfterFirst.item.seq);
    expect(bidLogAfterSecond.items.length).toBe(bidLogAfterFirst.items.length);
  });

  test("replay with same timestamp is idempotent for rejected bid too", async () => {
    const bidderA = await createClient("conn-test-18", "u_bidder_1");

    await subscribeAuction(bidderA, "auc-1001");
    clearMessages(bidderA);

    const fixedTimestamp = Date.now();

    await placeBid({
      client: bidderA,
      bidAmount: 10050,
      timestamp: fixedTimestamp,
    });

    const firstRejected = await waitForMessage(
      bidderA,
      (message) =>
        message.type === "bidRejected" &&
        message.reason === "MIN_INCREMENT_NOT_REACHED" &&
        message.bidAmount === 10050,
    );

    const stateAfterFirst = await getAuctionState();
    const bidLogAfterFirst = await getBidLog();

    await placeBid({
      client: bidderA,
      bidAmount: 10050,
      timestamp: fixedTimestamp,
    });

    const secondRejected = await waitForMessage(
      bidderA,
      (message) =>
        message.type === "bidRejected" &&
        message.reason === "MIN_INCREMENT_NOT_REACHED" &&
        message.bidAmount === 10050,
    );

    const stateAfterSecond = await getAuctionState();
    const bidLogAfterSecond = await getBidLog();

    expect(firstRejected.reason).toBe(secondRejected.reason);
    expect(stateAfterSecond.item.seq).toBe(stateAfterFirst.item.seq);
    expect(bidLogAfterSecond.items.length).toBe(bidLogAfterFirst.items.length);
  });
});
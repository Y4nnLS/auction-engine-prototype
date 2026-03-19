const LOCAL_ENGINE_BASE_URL =
  process.env.ENGINE_BASE_URL ?? "http://127.0.0.1:3001";

async function main(): Promise<void> {
  const response = await fetch(`${LOCAL_ENGINE_BASE_URL}/debug/reset-auction`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      auctionId: "auc-1001",
      dealerId: "dealer-01",
      leaderBidderId: "u_bidder_1",
      leaderBidAmount: 10000,
      autoBidBidderId: "u_bidder_2",
      maxBidAmount: 12000,
      includeAutoBid: false,
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Failed to seed local auction: ${response.status} ${text}`);
  }

  const payload = await response.json();

  console.log("Local auction seeded successfully:");
  console.log(JSON.stringify(payload, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

export {};
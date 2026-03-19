import { ENGINE_BASE_URL } from "./config";

export async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${ENGINE_BASE_URL}${path}`, init);

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`HTTP ${response.status} on ${path}: ${text}`);
  }

  return response.json() as Promise<T>;
}

export async function resetAuction(params?: {
  includeAutoBid?: boolean;
  leaderBidderId?: string;
  leaderBidAmount?: number;
  autoBidBidderId?: string;
  maxBidAmount?: number;
}): Promise<void> {
  await fetchJson("/debug/reset-auction", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      auctionId: "auc-1001",
      dealerId: "dealer-01",
      leaderBidderId: params?.leaderBidderId ?? "u_bidder_1",
      leaderBidAmount: params?.leaderBidAmount ?? 10000,
      autoBidBidderId: params?.autoBidBidderId ?? "u_bidder_2",
      maxBidAmount: params?.maxBidAmount ?? 12000,
      includeAutoBid: params?.includeAutoBid ?? false,
    }),
  });
}

export async function getAuctionState() {
  return fetchJson<{ auctionId: string; item: any }>("/debug/auction-state/auc-1001");
}

export async function getBidLog() {
  return fetchJson<{ auctionId: string; items: any[] }>("/debug/bid-log/auc-1001");
}

export async function getAutoBids() {
  return fetchJson<{ auctionId: string; items: any[] }>("/debug/auto-bids/auc-1001");
}

export async function getConnection(connectionId: string) {
  return fetchJson<{ connectionId: string; item: any }>(
    `/debug/connection/${encodeURIComponent(connectionId)}`,
  );
}
import { AUTH_BASE_URL } from "./config";

export async function issueTestToken(params: {
  bidderId: string;
  dealerIds?: string[];
  auctionIds?: string[];
  scopes?: string[];
  expiresInSeconds?: number;
}): Promise<string> {
  const response = await fetch(`${AUTH_BASE_URL}/issue-token`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      bidderId: params.bidderId,
      principalId: params.bidderId,
      dealerIds: params.dealerIds ?? ["dealer-01"],
      auctionIds: params.auctionIds ?? [],
      scopes: params.scopes ?? ["auction:bid"],
      expiresInSeconds: params.expiresInSeconds ?? 3600,
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to issue token: ${response.status}`);
  }

  const payload = (await response.json()) as { token: string };
  return `Bearer ${payload.token}`;
}
import { afterEach, beforeAll, beforeEach, expect } from "vitest";

import { fetchJson, resetAuction } from "./debug-api-helpers";
import { closeAllActiveClients } from "./websocket-test-client";

type RegisterAuctionEngineSuiteHooksOptions = {
  checkHealth?: boolean;
  includeAutoBid?: boolean;
};

export function registerAuctionEngineSuiteHooks(
  options?: RegisterAuctionEngineSuiteHooksOptions,
): void {
  if (options?.checkHealth) {
    beforeAll(async () => {
      const health = await fetchJson<{ service: string; status: string }>("/health");
      expect(health.status).toBe("ok");
    });
  }

  beforeEach(async () => {
    await resetAuction({
      includeAutoBid: options?.includeAutoBid ?? false,
    });
  });

  afterEach(async () => {
    await closeAllActiveClients();
  });
}
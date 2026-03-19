import type { WebSocket } from "ws";

// #region In-memory socket hub

/**
 * In-memory registry of live WebSocket connections and their subscriptions.
 *
 * This hub is responsible only for runtime fan-out of messages to currently
 * connected sockets. Persistent subscription state lives in DynamoDB.
 */
export class InMemorySocketHub {
  private readonly sockets = new Map<string, WebSocket>();
  private readonly auctionSubscriptionsByConnection = new Map<string, Set<string>>();
  private readonly dealerSubscriptionsByConnection = new Map<string, Set<string>>();

  registerConnection(connectionId: string, socket: WebSocket): void {
    this.sockets.set(connectionId, socket);

    if (!this.auctionSubscriptionsByConnection.has(connectionId)) {
      this.auctionSubscriptionsByConnection.set(connectionId, new Set());
    }

    if (!this.dealerSubscriptionsByConnection.has(connectionId)) {
      this.dealerSubscriptionsByConnection.set(connectionId, new Set());
    }
  }

  unregisterConnection(connectionId: string): void {
    this.sockets.delete(connectionId);
    this.auctionSubscriptionsByConnection.delete(connectionId);
    this.dealerSubscriptionsByConnection.delete(connectionId);
  }

  setSubscriptions(params: {
    connectionId: string;
    auctionIds: string[];
    dealerIds: string[];
  }): void {
    const { connectionId, auctionIds, dealerIds } = params;

    this.auctionSubscriptionsByConnection.set(connectionId, new Set(auctionIds));
    this.dealerSubscriptionsByConnection.set(connectionId, new Set(dealerIds));
  }

  addSubscriptions(params: {
    connectionId: string;
    auctionIds: string[];
    dealerIds: string[];
  }): void {
    const { connectionId, auctionIds, dealerIds } = params;

    const auctionSet =
      this.auctionSubscriptionsByConnection.get(connectionId) ?? new Set<string>();
    const dealerSet =
      this.dealerSubscriptionsByConnection.get(connectionId) ?? new Set<string>();

    for (const auctionId of auctionIds) {
      auctionSet.add(auctionId);
    }

    for (const dealerId of dealerIds) {
      dealerSet.add(dealerId);
    }

    this.auctionSubscriptionsByConnection.set(connectionId, auctionSet);
    this.dealerSubscriptionsByConnection.set(connectionId, dealerSet);
  }

  removeSubscriptions(params: {
    connectionId: string;
    auctionIds: string[];
    dealerIds: string[];
  }): void {
    const { connectionId, auctionIds, dealerIds } = params;

    const auctionSet =
      this.auctionSubscriptionsByConnection.get(connectionId) ?? new Set<string>();
    const dealerSet =
      this.dealerSubscriptionsByConnection.get(connectionId) ?? new Set<string>();

    for (const auctionId of auctionIds) {
      auctionSet.delete(auctionId);
    }

    for (const dealerId of dealerIds) {
      dealerSet.delete(dealerId);
    }

    this.auctionSubscriptionsByConnection.set(connectionId, auctionSet);
    this.dealerSubscriptionsByConnection.set(connectionId, dealerSet);
  }

  private collectTargets(params: {
    auctionId?: string;
    dealerId?: string;
  }): string[] {
    const { auctionId, dealerId } = params;
    const targets = new Set<string>();

    if (auctionId) {
      for (const [connectionId, auctionSubscriptions] of this.auctionSubscriptionsByConnection.entries()) {
        if (auctionSubscriptions.has(auctionId)) {
          targets.add(connectionId);
        }
      }
    }

    if (dealerId) {
      for (const [connectionId, dealerSubscriptions] of this.dealerSubscriptionsByConnection.entries()) {
        if (dealerSubscriptions.has(dealerId)) {
          targets.add(connectionId);
        }
      }
    }

    return Array.from(targets);
  }

  broadcast(params: {
    auctionId?: string;
    dealerId?: string;
    payload: unknown;
  }): void {
    const { auctionId, dealerId, payload } = params;
    const targets = this.collectTargets({ auctionId, dealerId });

    for (const connectionId of targets) {
      const socket = this.sockets.get(connectionId);

      if (!socket || socket.readyState !== 1) {
        continue;
      }

      socket.send(JSON.stringify(payload));
    }
  }
}

// #endregion
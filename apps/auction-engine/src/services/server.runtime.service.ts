import {
  buildSnapshotEvent,
  buildSubscribedEvent,
  mapInternalEventToWireEvent,
  sendWireJson,
} from "../contracts.js";
import type {
  ConnectedSocketContext,
  ServerDependencies,
} from "../types/server.types.js";
import type {
  AuctionState,
  ServerEvent,
  SnapshotEvent,
} from "../types/core.types.js";

// #region Internal helpers

function getAuctionIdFromEvent(event: ServerEvent): string | undefined {
  if ("auctionId" in event && typeof event.auctionId === "string") {
    return event.auctionId;
  }

  return undefined;
}

function getSnapshotStateFromEvent(event: ServerEvent): AuctionState | null {
  if (event.type === "snapshot") {
    const snapshotEvent = event as SnapshotEvent;
    return snapshotEvent.auction ?? null;
  }

  return null;
}

// #endregion

// #region Runtime orchestration helpers

/**
 * Loads the dealerId for an auction from persisted state.
 */
export async function getDealerIdByAuctionId(
  deps: ServerDependencies,
  auctionId: string,
): Promise<string | undefined> {
  const auctionState =
    await deps.auctionStateRepository.getByAuctionId(auctionId);

  return auctionState?.dealerId;
}

/**
 * Broadcasts internal events after mapping them to the public wire contract.
 *
 * Important:
 * - prefers the snapshot state when the current event is a snapshot
 * - falls back to persisted state only when necessary
 * - resolves auctionId/dealerId per event to avoid mapping with stale/newer data
 */
export async function broadcastWireEvents(
  deps: ServerDependencies,
  params: {
    auctionId?: string;
    dealerId?: string | null;
    events: ServerEvent[];
  },
): Promise<void> {
  const { auctionId, dealerId, events } = params;

  let fallbackState: AuctionState | null = null;

  if (auctionId) {
    fallbackState = await deps.auctionStateRepository.getByAuctionId(auctionId);
  }

  for (const event of events) {
    const eventAuctionId = getAuctionIdFromEvent(event) ?? auctionId;

    let eventState = getSnapshotStateFromEvent(event);

    if (!eventState && eventAuctionId && (!fallbackState || fallbackState.auctionId !== eventAuctionId)) {
      fallbackState =
        await deps.auctionStateRepository.getByAuctionId(eventAuctionId);
    }

    if (!eventState) {
      eventState = fallbackState;
    }

    const resolvedDealerId =
      dealerId ??
      eventState?.dealerId ??
      null;

    const wireEvent = mapInternalEventToWireEvent({
      event,
      dealerId: resolvedDealerId,
      state: eventState,
    });

    deps.socketHub.broadcast({
      auctionId: eventAuctionId,
      dealerId: resolvedDealerId ?? undefined,
      payload: wireEvent,
    });
  }
}

/**
 * Synchronizes in-memory socket subscriptions with the persisted registry.
 */
export async function syncSocketHubSubscriptions(
  deps: ServerDependencies,
  connectionId: string,
): Promise<void> {
  const subscriptions =
    await deps.connectionRegistryRepository.getSubscriptions(connectionId);

  deps.socketHub.setSubscriptions({
    connectionId,
    auctionIds: subscriptions.auctionSubscriptions,
    dealerIds: subscriptions.dealerSubscriptions,
  });
}

/**
 * Ensures the current socket is subscribed to the target auction before
 * auction-scoped events are emitted back to that socket.
 */
export async function ensureAuctionSubscription(
  deps: ServerDependencies,
  params: {
    context: ConnectedSocketContext;
    auctionId: string;
  },
): Promise<void> {
  const { context, auctionId } = params;
  const { connectionId, bidderId, socket } = context;

  const currentConnection =
    await deps.connectionRegistryRepository.getSubscriptions(connectionId);

  const alreadySubscribed =
    currentConnection.auctionSubscriptions.includes(auctionId);

  if (alreadySubscribed) {
    return;
  }

  const result = await deps.subscriptionService.subscribe({
    connectionId,
    bidderId,
    scope: {
      auctionIds: [auctionId],
      dealerIds: [],
    },
  });

  await syncSocketHubSubscriptions(deps, connectionId);

  sendWireJson(
    socket,
    buildSubscribedEvent({
      type: "subscribed",
      auctionIds: [auctionId],
      dealerIds: [],
    }),
  );

  for (const snapshot of result.snapshots) {
    sendWireJson(socket, buildSnapshotEvent(snapshot));
  }
}

// #endregion
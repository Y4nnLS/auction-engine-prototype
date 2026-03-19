import type { FastifyInstance } from "fastify";
import type { RawData } from "ws";

import {
  buildConnectedEvent,
  buildPongEvent,
  buildSnapshotEvent,
  buildSubscribedEvent,
  buildUnsubscribedEvent,
  mapInternalEventToWireEvent,
  parseClientCommand,
  sendWireJson,
} from "../contracts.js";
import type {
  ConnectedSocketContext,
  ServerDependencies,
  WsConnectQuery,
} from "../types/server.types.js";
import {
  normalizeSubscriptionScope,
  rawDataToString,
} from "../utils/core.utils.js";
import {
  buildIdentityMismatchError,
  extractDealerIdFromSnapshot,
} from "../utils/server.utils.js";
import {
  broadcastWireEvents,
  ensureAuctionSubscription,
  getDealerIdByAuctionId,
  syncSocketHubSubscriptions,
} from "../services/server.runtime.service.js";

// #region WebSocket helpers

async function runAutoBidResolution(
  deps: ServerDependencies,
  params: {
    auctionId: string;
    dealerId?: string | null;
  },
): Promise<void> {
  const { auctionId, dealerId } = params;

  const resolvedDealerId =
    dealerId ?? (await getDealerIdByAuctionId(deps, auctionId));

  await deps.autoBidService.resolveAuction(
    auctionId,
    async (events) => {
      await broadcastWireEvents(deps, {
        auctionId,
        dealerId: resolvedDealerId,
        events,
      });
    },
  );
}

// #endregion

// #region WebSocket command handlers

async function handleSubscribeCommand(
  deps: ServerDependencies,
  params: {
    context: ConnectedSocketContext;
    data: {
      auctionId?: string;
      auctionIds?: string[];
      dealerId?: string;
      dealerIds?: string[];
    };
  },
): Promise<void> {
  const { context, data } = params;
  const { connectionId, bidderId, socket } = context;

  const scope = normalizeSubscriptionScope(data);

  if (!scope) {
    sendWireJson(socket, {
      type: "error",
      code: "INVALID_SUBSCRIPTION_SCOPE",
      message: "At least one auctionId or dealerId is required.",
    });
    return;
  }

  const result = await deps.subscriptionService.subscribe({
    connectionId,
    bidderId,
    scope,
  });

  await syncSocketHubSubscriptions(deps, connectionId);

  sendWireJson(
    socket,
    buildSubscribedEvent({
      type: "subscribed",
      auctionIds: scope.auctionIds,
      dealerIds: scope.dealerIds,
    }),
  );

  for (const snapshot of result.snapshots) {
    sendWireJson(socket, buildSnapshotEvent(snapshot));
  }
}

async function handleUnsubscribeCommand(
  deps: ServerDependencies,
  params: {
    context: ConnectedSocketContext;
    data: {
      auctionId?: string;
      auctionIds?: string[];
      dealerId?: string;
      dealerIds?: string[];
    };
  },
): Promise<void> {
  const { context, data } = params;
  const { connectionId, socket } = context;

  const scope = normalizeSubscriptionScope(data);

  if (!scope) {
    sendWireJson(socket, {
      type: "error",
      code: "INVALID_SUBSCRIPTION_SCOPE",
      message: "At least one auctionId or dealerId is required.",
    });
    return;
  }

  const result = await deps.subscriptionService.unsubscribe({
    connectionId,
    scope,
  });

  if (!result) {
    sendWireJson(socket, {
      type: "error",
      code: "CONNECTION_NOT_FOUND",
      message: "Connection registry item not found.",
    });
    return;
  }

  await syncSocketHubSubscriptions(deps, connectionId);

  sendWireJson(
    socket,
    buildUnsubscribedEvent({
      type: "unsubscribed",
      auctionIds: scope.auctionIds,
      dealerIds: scope.dealerIds,
    }),
  );
}

async function handlePlaceBidCommand(
  deps: ServerDependencies,
  params: {
    context: ConnectedSocketContext;
    data: {
      auctionId: string;
      bidAmount: number;
      timestamp: number;
      token?: string;
    };
  },
): Promise<void> {
  const { context, data } = params;
  const { bidderId, socket } = context;
  const { auctionId, bidAmount, timestamp, token } = data;

  const tokenAuth = await deps.authService.validateToken(token);

  if (!tokenAuth.ok) {
    sendWireJson(socket, tokenAuth.error);
    return;
  }

  if (tokenAuth.user.bidderId !== bidderId) {
    sendWireJson(socket, buildIdentityMismatchError());
    return;
  }

  const authorization =
    await deps.authorizationService.authorizeAuctionAccess(
      tokenAuth.user,
      auctionId,
    );

  if (!authorization.ok) {
    sendWireJson(socket, authorization.error);
    return;
  }

  await ensureAuctionSubscription(deps, {
    context,
    auctionId,
  });

  const result = await deps.biddingService.placeBid({
    auctionId,
    bidderId: tokenAuth.user.bidderId,
    bidAmount,
    timestamp,
    source: "MANUAL",
  });

  const dealerId =
    extractDealerIdFromSnapshot(result.accepted ? result.snapshot : undefined) ??
    (await getDealerIdByAuctionId(deps, auctionId));

  if (!result.accepted) {
    const currentState =
      await deps.auctionStateRepository.getByAuctionId(auctionId);

    sendWireJson(
      socket,
      mapInternalEventToWireEvent({
        event: result.bidRejected,
        dealerId: dealerId ?? currentState?.dealerId ?? null,
        state: currentState,
      }),
    );

    return;
  }

  await broadcastWireEvents(deps, {
    auctionId,
    dealerId,
    events: [
      result.bidAccepted,
      ...(result.leaderChanged ? [result.leaderChanged] : []),
      result.snapshot,
    ],
  });

  await runAutoBidResolution(deps, {
    auctionId,
    dealerId,
  });
}

async function handleSetMaxBidCommand(
  deps: ServerDependencies,
  params: {
    context: ConnectedSocketContext;
    data: {
      auctionId: string;
      maxBidAmount: number;
      timestamp: number;
      token?: string;
    };
  },
): Promise<void> {
  const { context, data } = params;
  const { socket, bidderId } = context;
  const { auctionId, maxBidAmount, token } = data;

  const tokenAuth = await deps.authService.validateToken(token);

  if (!tokenAuth.ok) {
    sendWireJson(socket, tokenAuth.error);
    return;
  }

  if (tokenAuth.user.bidderId !== bidderId) {
    sendWireJson(socket, buildIdentityMismatchError());
    return;
  }

  const authorization =
    await deps.authorizationService.authorizeAuctionAccess(
      tokenAuth.user,
      auctionId,
    );

  if (!authorization.ok) {
    sendWireJson(socket, authorization.error);
    return;
  }

  await ensureAuctionSubscription(deps, {
    context,
    auctionId,
  });

  const result = await deps.autoBidService.setMaxBid({
    auctionId,
    bidderId: tokenAuth.user.bidderId,
    maxBidAmount,
  });

  if (!result.ok) {
    sendWireJson(socket, result.error);
    return;
  }

  const dealerId = await getDealerIdByAuctionId(deps, auctionId);

  await broadcastWireEvents(deps, {
    auctionId,
    dealerId,
    events: [result.event],
  });

  await runAutoBidResolution(deps, {
    auctionId,
    dealerId,
  });
}

async function handleCancelMaxBidCommand(
  deps: ServerDependencies,
  params: {
    context: ConnectedSocketContext;
    data: {
      auctionId: string;
      timestamp: number;
      token?: string;
    };
  },
): Promise<void> {
  const { context, data } = params;
  const { socket, bidderId } = context;
  const { auctionId, token } = data;

  const tokenAuth = await deps.authService.validateToken(token);

  if (!tokenAuth.ok) {
    sendWireJson(socket, tokenAuth.error);
    return;
  }

  if (tokenAuth.user.bidderId !== bidderId) {
    sendWireJson(socket, buildIdentityMismatchError());
    return;
  }

  const authorization =
    await deps.authorizationService.authorizeAuctionAccess(
      tokenAuth.user,
      auctionId,
    );

  if (!authorization.ok) {
    sendWireJson(socket, authorization.error);
    return;
  }

  await ensureAuctionSubscription(deps, {
    context,
    auctionId,
  });

  const result = await deps.autoBidService.cancelMaxBid({
    auctionId,
    bidderId: tokenAuth.user.bidderId,
  });

  if (!result.ok) {
    sendWireJson(socket, result.error);
    return;
  }

  const dealerId = await getDealerIdByAuctionId(deps, auctionId);

  await broadcastWireEvents(deps, {
    auctionId,
    dealerId,
    events: [result.event],
  });

  await runAutoBidResolution(deps, {
    auctionId,
    dealerId,
  });
}

async function handleOpenAuctionCommand(
  deps: ServerDependencies,
  params: {
    context: ConnectedSocketContext;
    data: {
      auctionId: string;
      dealerId?: string;
    };
  },
): Promise<void> {
  const { context, data } = params;
  const { auctionId, dealerId } = data;
  const { bidderId } = context;

  const result = await deps.auctionLifecycleService.openAuction({
    auctionId,
    dealerId: dealerId ?? "dealer-01",
  });

  if (!result.ok) {
    sendWireJson(context.socket, result.error);
    return;
  }

  await ensureAuctionSubscription(deps, {
    context: {
      ...context,
      bidderId,
    },
    auctionId,
  });

  await broadcastWireEvents(deps, {
    auctionId,
    dealerId: result.snapshot.auction?.dealerId,
    events: [result.snapshot],
  });
}

async function handleCloseAuctionCommand(
  deps: ServerDependencies,
  params: {
    context: ConnectedSocketContext;
    data: {
      auctionId: string;
    };
  },
): Promise<void> {
  const { context, data } = params;
  const { auctionId } = data;

  await ensureAuctionSubscription(deps, {
    context,
    auctionId,
  });

  const result = await deps.auctionLifecycleService.closeAuction({
    auctionId,
  });

  if (!result.ok) {
    sendWireJson(context.socket, result.error);
    return;
  }

  await broadcastWireEvents(deps, {
    auctionId,
    dealerId: result.snapshot.auction?.dealerId,
    events: [result.auctionClosed, result.snapshot],
  });
}

async function handleParsedCommand(
  deps: ServerDependencies,
  params: {
    context: ConnectedSocketContext;
    command: ReturnType<typeof parseClientCommand>;
  },
): Promise<void> {
  const { context, command } = params;

  if (!command) {
    sendWireJson(context.socket, {
      type: "error",
      code: "INVALID_MESSAGE",
      message: "Invalid WebSocket message format.",
    });
    return;
  }

  if (command.action === "ping") {
    sendWireJson(
      context.socket,
      buildPongEvent({
        type: "pong",
        timestamp: Date.now(),
      }),
    );
    return;
  }

  if (command.action === "subscribe") {
    await handleSubscribeCommand(deps, {
      context,
      data: command.data,
    });
    return;
  }

  if (command.action === "unsubscribe") {
    await handleUnsubscribeCommand(deps, {
      context,
      data: command.data,
    });
    return;
  }

  if (command.action === "placeBid") {
    await handlePlaceBidCommand(deps, {
      context,
      data: command.data,
    });
    return;
  }

  if (command.action === "setMaxBid") {
    await handleSetMaxBidCommand(deps, {
      context,
      data: command.data,
    });
    return;
  }

  if (command.action === "cancelMaxBid") {
    await handleCancelMaxBidCommand(deps, {
      context,
      data: command.data,
    });
    return;
  }

  if (command.action === "openAuction") {
    await handleOpenAuctionCommand(deps, {
      context,
      data: command.data,
    });
    return;
  }

  if (command.action === "closeAuction") {
    await handleCloseAuctionCommand(deps, {
      context,
      data: command.data,
    });
    return;
  }

  sendWireJson(context.socket, {
    type: "error",
    code: "UNSUPPORTED_ACTION",
    message: "Unsupported WebSocket action.",
  });
}

// #endregion

// #region WebSocket route registration

/**
 * Registers the main WebSocket endpoint of the auction engine.
 */
export function registerWebSocketRoutes(
  app: FastifyInstance,
  deps: ServerDependencies,
): void {
  app.register(async function wsRoutes(fastify) {
    fastify.get("/ws", { websocket: true }, async (socket, request) => {
      const query = request.query as WsConnectQuery;

      const connectionId =
        typeof query.connectionId === "string" ? query.connectionId : null;
      const connectToken =
        typeof query.token === "string" ? query.token : null;

      if (!connectionId || !connectToken) {
        sendWireJson(socket, {
          type: "error",
          code: "MISSING_CONNECTION_CONTEXT",
          message: "connectionId and token are required in the query string.",
        });

        socket.close(1008, "Missing connection context");
        return;
      }

      const connectAuth = await deps.authService.validateToken(connectToken);

      if (!connectAuth.ok) {
        sendWireJson(socket, connectAuth.error);
        socket.close(1008, "Invalid token");
        return;
      }

      const bidderId = connectAuth.user.bidderId;

      deps.socketHub.registerConnection(connectionId, socket);

      await deps.subscriptionService.registerConnection({
        connectionId,
        bidderId,
      });

      await syncSocketHubSubscriptions(deps, connectionId);

      sendWireJson(
        socket,
        buildConnectedEvent({
          type: "connected",
          connectionId,
          bidderId,
          message: "Auction Engine WS connected",
        }),
      );

      const context: ConnectedSocketContext = {
        connectionId,
        bidderId,
        socket,
      };

      socket.on("message", async (raw: RawData) => {
        try {
          const rawMessage = rawDataToString(raw);
          const command = parseClientCommand(rawMessage);

          await handleParsedCommand(deps, {
            context,
            command,
          });
        } catch (error) {
          fastify.log.error(error);

          sendWireJson(socket, {
            type: "error",
            code: "INTERNAL_ERROR",
            message: "Unexpected error while processing WebSocket message.",
          });
        }
      });

      socket.on("close", async () => {
        try {
          deps.socketHub.unregisterConnection(connectionId);
          await deps.connectionRegistryRepository.deleteByConnectionId(
            connectionId,
          );
        } catch (error) {
          fastify.log.error(error);
        }
      });
    });
  });
}

// #endregion
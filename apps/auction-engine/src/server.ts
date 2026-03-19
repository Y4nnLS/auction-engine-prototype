import Fastify from "fastify";
import websocket from "@fastify/websocket";

import { ensureTablesExist } from "./ensure-tables.js";
import { env } from "./config.js";
import { AuthService, AuthorizationService } from "./auth.js";
import { InMemorySocketHub } from "./core.js";
import {
  AuctionStateRepository,
  AutoBidConfigRepository,
  BidLogRepository,
  ConnectionRegistryRepository,
} from "./repositories/core.repositories.js";
import {
  AuctionLifecycleService,
  AutoBidService,
  BiddingService,
  SubscriptionService,
} from "./services/core.services.js";
import { registerHealthRoutes } from "./routes/server.health.routes.js";
import { registerDebugRoutes } from "./routes/server.debug.routes.js";
import { registerWebSocketRoutes } from "./routes/server.websocket.routes.js";

// #region Dependency graph

const auctionStateRepository = new AuctionStateRepository();
const bidLogRepository = new BidLogRepository();
const connectionRegistryRepository = new ConnectionRegistryRepository();
const autoBidConfigRepository = new AutoBidConfigRepository();

const authService = new AuthService();
const authorizationService = new AuthorizationService(auctionStateRepository);

const subscriptionService = new SubscriptionService(
  auctionStateRepository,
  connectionRegistryRepository,
);

const biddingService = new BiddingService(
  auctionStateRepository,
  bidLogRepository,
);

const autoBidService = new AutoBidService(
  auctionStateRepository,
  autoBidConfigRepository,
  biddingService,
);

const auctionLifecycleService = new AuctionLifecycleService(
  auctionStateRepository,
);

const socketHub = new InMemorySocketHub();

// #endregion

// #region App bootstrap

const app = Fastify({
  logger: true,
});

await app.register(websocket);

// #endregion

// #region Route registration

registerHealthRoutes(app);

registerDebugRoutes(app, {
  auctionStateRepository,
  bidLogRepository,
  connectionRegistryRepository,
  autoBidConfigRepository,
  authService,
  authorizationService,
  subscriptionService,
  biddingService,
  autoBidService,
  auctionLifecycleService,
  socketHub,
});

registerWebSocketRoutes(app, {
  auctionStateRepository,
  bidLogRepository,
  connectionRegistryRepository,
  autoBidConfigRepository,
  authService,
  authorizationService,
  subscriptionService,
  biddingService,
  autoBidService,
  auctionLifecycleService,
  socketHub,
});

// #endregion

// #region Startup

await ensureTablesExist();

await app.listen({
  port: env.app.port,
  host: env.app.host,
});

console.log(`Auction Engine running on http://${env.app.host}:${env.app.port}`);

// #endregion
import type { FastifyInstance } from "fastify";
import { ListTablesCommand } from "@aws-sdk/client-dynamodb";

import { dynamoDbClient } from "../config.js";

// #region Health routes

/**
 * Registers basic health-check endpoints for the auction engine.
 */
export function registerHealthRoutes(app: FastifyInstance): void {
  app.get("/health", async () => {
    return {
      service: "auction-engine",
      status: "ok",
    };
  });

  app.get("/health/dynamodb", async () => {
    const result = await dynamoDbClient.send(new ListTablesCommand({}));

    return {
      service: "auction-engine",
      dynamodb: "ok",
      tables: result.TableNames ?? [],
    };
  });
}

// #endregion
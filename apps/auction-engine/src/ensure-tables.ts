import {
  CreateTableCommand,
  DescribeTableCommand,
  ResourceNotFoundException,
} from "@aws-sdk/client-dynamodb";

import { TABLE_DEFINITIONS, dynamoDbClient } from "./config.js";

// #region Internal timing helpers

/**
 * Waits for the provided number of milliseconds.
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// #endregion

// #region Table state helpers

/**
 * Returns whether a DynamoDB table already exists.
 *
 * This treats ResourceNotFoundException as a normal "false" result and
 * rethrows any other unexpected error.
 */
async function tableExists(tableName: string): Promise<boolean> {
  try {
    await dynamoDbClient.send(
      new DescribeTableCommand({
        TableName: tableName,
      }),
    );

    return true;
  } catch (error) {
    if (error instanceof ResourceNotFoundException) {
      return false;
    }

    throw error;
  }
}

/**
 * Waits until the target table reaches ACTIVE status.
 *
 * If the table does not yet exist, the function keeps polling until
 * DynamoDB can describe it and it becomes ACTIVE.
 */
async function waitForTableActive(tableName: string): Promise<void> {
  while (true) {
    try {
      const response = await dynamoDbClient.send(
        new DescribeTableCommand({
          TableName: tableName,
        }),
      );

      const status = response.Table?.TableStatus;

      if (status === "ACTIVE") {
        return;
      }
    } catch (error) {
      if (!(error instanceof ResourceNotFoundException)) {
        throw error;
      }
    }

    await sleep(1000);
  }
}

/**
 * Creates a DynamoDB table when needed and waits until it becomes ACTIVE.
 */
async function createTableIfNeeded(
  tableDefinition: (typeof TABLE_DEFINITIONS)[number],
): Promise<void> {
  const tableName = tableDefinition.TableName;

  if (!tableName) {
    throw new Error("Table definition without TableName.");
  }

  const exists = await tableExists(tableName);

  if (!exists) {
    await dynamoDbClient.send(new CreateTableCommand(tableDefinition));
  }

  await waitForTableActive(tableName);
}

// #endregion

// #region Public API

/**
 * Ensures that all required DynamoDB tables exist and are ACTIVE before
 * the application continues startup.
 */
export async function ensureTablesExist(): Promise<void> {
  for (const tableDefinition of TABLE_DEFINITIONS) {
    await createTableIfNeeded(tableDefinition);
  }
}

// #endregion
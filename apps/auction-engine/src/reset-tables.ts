import {
  CreateTableCommand,
  DeleteTableCommand,
  DescribeTableCommand,
  ResourceNotFoundException,
} from "@aws-sdk/client-dynamodb";

import { TABLE_DEFINITIONS, dynamoDbClient } from "./config.js";

// #region Table existence helpers

/**
 * Returns whether a DynamoDB table currently exists.
 *
 * ResourceNotFoundException is treated as a normal "false" result.
 * Any other error is rethrown.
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
 * Waits until the target table is fully deleted.
 */
async function waitUntilDeleted(tableName: string): Promise<void> {
  while (true) {
    const exists = await tableExists(tableName);

    if (!exists) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

// #endregion

// #region Drop/create helpers

/**
 * Deletes every configured table that currently exists.
 *
 * The current behavior intentionally skips missing tables and logs that case.
 */
async function dropTables(): Promise<void> {
  for (const tableDefinition of TABLE_DEFINITIONS) {
    const tableName = tableDefinition.TableName;

    if (!tableName) {
      continue;
    }

    const exists = await tableExists(tableName);

    if (!exists) {
      console.log(`Tabela não existe, pulando delete: ${tableName}`);
      continue;
    }

    await dynamoDbClient.send(
      new DeleteTableCommand({
        TableName: tableName,
      }),
    );

    await waitUntilDeleted(tableName);
    console.log(`Tabela removida: ${tableName}`);
  }
}

/**
 * Recreates all configured tables.
 */
async function createTables(): Promise<void> {
  for (const tableDefinition of TABLE_DEFINITIONS) {
    const tableName = tableDefinition.TableName;

    if (!tableName) {
      throw new Error("Table definition without TableName.");
    }

    await dynamoDbClient.send(new CreateTableCommand(tableDefinition));
    console.log(`Tabela criada: ${tableName}`);
  }
}

// #endregion

// #region Script entrypoint

/**
 * Drops all existing configured tables and recreates them from scratch.
 */
async function main(): Promise<void> {
  await dropTables();
  await createTables();
  console.log("Drop + recreate concluído.");
}

main().catch((error) => {
  console.error("Erro ao resetar tabelas:", error);
  process.exit(1);
});

// #endregion
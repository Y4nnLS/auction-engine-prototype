import {
  CreateTableCommand,
  DescribeTableCommand,
  ResourceNotFoundException,
} from "@aws-sdk/client-dynamodb";

import { TABLE_DEFINITIONS, dynamoDbClient } from "./config.js";

// #region Table existence helpers

/**
 * Returns whether a DynamoDB table already exists.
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
 * Creates a table only when it does not already exist.
 *
 * The current behavior intentionally logs whether the table was created
 * or was already present.
 */
async function createTableIfNeeded(
  tableDefinition: (typeof TABLE_DEFINITIONS)[number],
): Promise<void> {
  const tableName = tableDefinition.TableName;

  if (!tableName) {
    throw new Error("Table definition without TableName.");
  }

  const exists = await tableExists(tableName);

  if (exists) {
    console.log(`Tabela já existe: ${tableName}`);
    return;
  }

  await dynamoDbClient.send(new CreateTableCommand(tableDefinition));
  console.log(`Tabela criada: ${tableName}`);
}

// #endregion

// #region Script entrypoint

/**
 * Creates all configured DynamoDB tables that are still missing.
 */
async function main(): Promise<void> {
  for (const tableDefinition of TABLE_DEFINITIONS) {
    await createTableIfNeeded(tableDefinition);
  }

  console.log("Criação de tabelas concluída.");
}

main().catch((error) => {
  console.error("Erro ao criar tabelas:", error);
  process.exit(1);
});

// #endregion
import {
  BatchWriteCommand,
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";

import { TABLE_NAMES, dynamoDbDocumentClient } from "../config.js";
import type {
  AuctionState,
  AutoBidConfigItem,
  BidLogEntry,
  ConnectionRegistryItem,
  ConnectionSubscriptionItem,
} from "../types/core.types.js";
import {
  AUCTION_STATE_SK,
  CONNECTION_META_SK,
  buildAuctionStatePk,
  buildAuctionSubscriptionSk,
  buildAutoBidConfigPk,
  buildAutoBidConfigSk,
  buildBidLogPk,
  buildBidLogSk,
  buildConnectionPk,
  buildDealerSubscriptionSk,
} from "../utils/core.utils.js";
import { chunkArray } from "../utils/utils.js";

// #region Auction state repository

/**
 * Repository for the current source-of-truth state of an auction.
 *
 * Schema (seção 8.2):
 *   PK = AUC#<auctionId>
 *   SK = STATE
 */
export class AuctionStateRepository {
  async getByAuctionId(auctionId: string): Promise<AuctionState | null> {
    const result = await dynamoDbDocumentClient.send(
      new GetCommand({
        TableName: TABLE_NAMES.auctionState,
        Key: {
          pk: buildAuctionStatePk(auctionId),
          sk: AUCTION_STATE_SK,
        },
      }),
    );

    return (result.Item as AuctionState | undefined) ?? null;
  }

  async save(state: AuctionState): Promise<void> {
    await dynamoDbDocumentClient.send(
      new PutCommand({
        TableName: TABLE_NAMES.auctionState,
        Item: {
          ...state,
          sk: AUCTION_STATE_SK,
        },
      }),
    );
  }

  async deleteByAuctionId(auctionId: string): Promise<void> {
    await dynamoDbDocumentClient.send(
      new DeleteCommand({
        TableName: TABLE_NAMES.auctionState,
        Key: {
          pk: buildAuctionStatePk(auctionId),
          sk: AUCTION_STATE_SK,
        },
      }),
    );
  }
}

// #endregion

// #region Bid log repository

/**
 * Repository for persisted bid attempts and their outcomes.
 *
 * Schema (seção 8.1):
 *   PK = AUC#<auctionId>
 *   SK = BID#TS#<timestamp>#BIDDER#<bidderId>
 */
export class BidLogRepository {
  async create(entry: BidLogEntry): Promise<void> {
    await dynamoDbDocumentClient.send(
      new PutCommand({
        TableName: TABLE_NAMES.bidLog,
        Item: entry,
      }),
    );
  }

  async getByNaturalKey(params: {
    auctionId: string;
    bidderId: string;
    timestamp: number;
  }): Promise<BidLogEntry | null> {
    const { auctionId, bidderId, timestamp } = params;

    const result = await dynamoDbDocumentClient.send(
      new GetCommand({
        TableName: TABLE_NAMES.bidLog,
        Key: {
          pk: buildBidLogPk(auctionId),
          sk: buildBidLogSk(timestamp, bidderId),
        },
      }),
    );

    return (result.Item as BidLogEntry | undefined) ?? null;
  }

  async listByAuctionId(auctionId: string): Promise<BidLogEntry[]> {
    const result = await dynamoDbDocumentClient.send(
      new QueryCommand({
        TableName: TABLE_NAMES.bidLog,
        KeyConditionExpression: "pk = :pk",
        ExpressionAttributeValues: {
          ":pk": buildBidLogPk(auctionId),
        },
      }),
    );

    return (result.Items as BidLogEntry[] | undefined) ?? [];
  }

  async deleteByAuctionId(auctionId: string): Promise<void> {
    const items = await this.listByAuctionId(auctionId);

    if (!items.length) {
      return;
    }

    const chunks = chunkArray(items, 25);

    for (const chunk of chunks) {
      await dynamoDbDocumentClient.send(
        new BatchWriteCommand({
          RequestItems: {
            [TABLE_NAMES.bidLog]: chunk.map((item) => ({
              DeleteRequest: {
                Key: { pk: item.pk, sk: item.sk },
              },
            })),
          },
        }),
      );
    }
  }
}

// #endregion

// #region Connection registry repository

/**
 * Repository for persisted connection metadata and subscription state.
 *
 * Schema (seção 8.3):
 *   Item de conexão:      PK = CONN#<connectionId>  SK = META
 *   Item de subscription: PK = CONN#<connectionId>  SK = SUB#AUC#<id> | SUB#DEALER#<id>
 *
 * Cada subscription é um item independente, permitindo evolução futura
 * com GSIs para fanout por leilão ou dealer.
 */
export class ConnectionRegistryRepository {
  // -- Connection META item --------------------------------------------------

  async getByConnectionId(
    connectionId: string,
  ): Promise<ConnectionRegistryItem | null> {
    const result = await dynamoDbDocumentClient.send(
      new GetCommand({
        TableName: TABLE_NAMES.connectionRegistry,
        Key: {
          pk: buildConnectionPk(connectionId),
          sk: CONNECTION_META_SK,
        },
      }),
    );

    return (result.Item as ConnectionRegistryItem | undefined) ?? null;
  }

  async save(item: ConnectionRegistryItem): Promise<void> {
    await dynamoDbDocumentClient.send(
      new PutCommand({
        TableName: TABLE_NAMES.connectionRegistry,
        Item: item,
      }),
    );
  }

  async deleteByConnectionId(connectionId: string): Promise<void> {
    // Remove o item META e todos os itens SUB da conexão
    const allItems = await this.listAllItemsByConnectionId(connectionId);

    if (!allItems.length) {
      return;
    }

    const chunks = chunkArray(allItems, 25);

    for (const chunk of chunks) {
      await dynamoDbDocumentClient.send(
        new BatchWriteCommand({
          RequestItems: {
            [TABLE_NAMES.connectionRegistry]: chunk.map((item) => ({
              DeleteRequest: {
                Key: { pk: item.pk, sk: item.sk },
              },
            })),
          },
        }),
      );
    }
  }

  private async listAllItemsByConnectionId(
    connectionId: string,
  ): Promise<Array<{ pk: string; sk: string }>> {
    const result = await dynamoDbDocumentClient.send(
      new QueryCommand({
        TableName: TABLE_NAMES.connectionRegistry,
        KeyConditionExpression: "pk = :pk",
        ExpressionAttributeValues: {
          ":pk": buildConnectionPk(connectionId),
        },
        ProjectionExpression: "pk, sk",
      }),
    );

    return (result.Items as Array<{ pk: string; sk: string }> | undefined) ?? [];
  }

  // -- Subscription items ----------------------------------------------------

  async addAuctionSubscription(params: {
    connectionId: string;
    auctionId: string;
    principalId: string;
    ttl: number;
  }): Promise<void> {
    const { connectionId, auctionId, principalId, ttl } = params;

    const item: ConnectionSubscriptionItem = {
      pk: buildConnectionPk(connectionId),
      sk: buildAuctionSubscriptionSk(auctionId),
      connectionId,
      principalId,
      ttl,
    };

    await dynamoDbDocumentClient.send(
      new PutCommand({
        TableName: TABLE_NAMES.connectionRegistry,
        Item: item,
      }),
    );
  }

  async addDealerSubscription(params: {
    connectionId: string;
    dealerId: string;
    principalId: string;
    ttl: number;
  }): Promise<void> {
    const { connectionId, dealerId, principalId, ttl } = params;

    const item: ConnectionSubscriptionItem = {
      pk: buildConnectionPk(connectionId),
      sk: buildDealerSubscriptionSk(dealerId),
      connectionId,
      principalId,
      ttl,
    };

    await dynamoDbDocumentClient.send(
      new PutCommand({
        TableName: TABLE_NAMES.connectionRegistry,
        Item: item,
      }),
    );
  }

  async removeAuctionSubscription(params: {
    connectionId: string;
    auctionId: string;
  }): Promise<void> {
    await dynamoDbDocumentClient.send(
      new DeleteCommand({
        TableName: TABLE_NAMES.connectionRegistry,
        Key: {
          pk: buildConnectionPk(params.connectionId),
          sk: buildAuctionSubscriptionSk(params.auctionId),
        },
      }),
    );
  }

  async removeDealerSubscription(params: {
    connectionId: string;
    dealerId: string;
  }): Promise<void> {
    await dynamoDbDocumentClient.send(
      new DeleteCommand({
        TableName: TABLE_NAMES.connectionRegistry,
        Key: {
          pk: buildConnectionPk(params.connectionId),
          sk: buildDealerSubscriptionSk(params.dealerId),
        },
      }),
    );
  }

  async listAuctionSubscriptions(connectionId: string): Promise<string[]> {
    const result = await dynamoDbDocumentClient.send(
      new QueryCommand({
        TableName: TABLE_NAMES.connectionRegistry,
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
        ExpressionAttributeValues: {
          ":pk": buildConnectionPk(connectionId),
          ":prefix": "SUB#AUC#",
        },
      }),
    );

    const items =
      (result.Items as ConnectionSubscriptionItem[] | undefined) ?? [];

    return items.map((item) => item.sk.replace("SUB#AUC#", ""));
  }

  async listDealerSubscriptions(connectionId: string): Promise<string[]> {
    const result = await dynamoDbDocumentClient.send(
      new QueryCommand({
        TableName: TABLE_NAMES.connectionRegistry,
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
        ExpressionAttributeValues: {
          ":pk": buildConnectionPk(connectionId),
          ":prefix": "SUB#DEALER#",
        },
      }),
    );

    const items =
      (result.Items as ConnectionSubscriptionItem[] | undefined) ?? [];

    return items.map((item) => item.sk.replace("SUB#DEALER#", ""));
  }

  /**
   * Retorna as subscriptions ativas de uma conexão agrupadas por dimensão.
   * Usado pelo SubscriptionService e pelo syncSocketHubSubscriptions.
   */
  async getSubscriptions(connectionId: string): Promise<{
    auctionSubscriptions: string[];
    dealerSubscriptions: string[];
  }> {
    const [auctionSubscriptions, dealerSubscriptions] = await Promise.all([
      this.listAuctionSubscriptions(connectionId),
      this.listDealerSubscriptions(connectionId),
    ]);

    return { auctionSubscriptions, dealerSubscriptions };
  }
}

// #endregion

// #region Auto-bid config repository

/**
 * Repository for auto-bid configuration per auction/bidder pair.
 *
 * Schema (seção 8.4):
 *   PK = AUC#<auctionId>
 *   SK = BIDDER#<bidderId>
 */
export class AutoBidConfigRepository {
  async getByAuctionIdAndBidderId(
    auctionId: string,
    bidderId: string,
  ): Promise<AutoBidConfigItem | null> {
    const result = await dynamoDbDocumentClient.send(
      new GetCommand({
        TableName: TABLE_NAMES.autoBidConfig,
        Key: {
          pk: buildAutoBidConfigPk(auctionId),
          sk: buildAutoBidConfigSk(bidderId),
        },
      }),
    );

    return (result.Item as AutoBidConfigItem | undefined) ?? null;
  }

  async save(item: AutoBidConfigItem): Promise<void> {
    await dynamoDbDocumentClient.send(
      new PutCommand({
        TableName: TABLE_NAMES.autoBidConfig,
        Item: item,
      }),
    );
  }

  async listByAuctionId(auctionId: string): Promise<AutoBidConfigItem[]> {
    const result = await dynamoDbDocumentClient.send(
      new QueryCommand({
        TableName: TABLE_NAMES.autoBidConfig,
        KeyConditionExpression: "pk = :pk",
        ExpressionAttributeValues: {
          ":pk": buildAutoBidConfigPk(auctionId),
        },
      }),
    );

    return (result.Items as AutoBidConfigItem[] | undefined) ?? [];
  }

  async listActiveByAuctionId(auctionId: string): Promise<AutoBidConfigItem[]> {
    const items = await this.listByAuctionId(auctionId);
    return items.filter((item) => item.isActive);
  }

  async deleteByAuctionId(auctionId: string): Promise<void> {
    const items = await this.listByAuctionId(auctionId);

    if (!items.length) {
      return;
    }

    const chunks = chunkArray(items, 25);

    for (const chunk of chunks) {
      await dynamoDbDocumentClient.send(
        new BatchWriteCommand({
          RequestItems: {
            [TABLE_NAMES.autoBidConfig]: chunk.map((item) => ({
              DeleteRequest: {
                Key: { pk: item.pk, sk: item.sk },
              },
            })),
          },
        }),
      );
    }
  }
}

// #endregion
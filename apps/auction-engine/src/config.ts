import {
  DynamoDBClient,
  type CreateTableCommandInput,
} from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

// #region Environment-derived auth settings

/**
 * Auth issuer used to validate JWT tokens.
 */
const authIssuer = process.env.AUTH_ISSUER ?? "http://localhost:3002";

/**
 * Expected JWT audience for the auction engine.
 */
const authAudience = process.env.AUTH_AUDIENCE ?? "auction-engine";

/**
 * JWKS endpoint used to resolve token signing keys.
 */
const authJwksUrl =
  process.env.AUTH_JWKS_URL ?? `${authIssuer}/.well-known/jwks.json`;

// #endregion

// #region Runtime environment config

/**
 * Centralized runtime configuration for the auction engine.
 *
 * This object groups app, DynamoDB and auth settings in a single place
 * so the rest of the codebase can depend on a stable config contract.
 */
export const env = {
  app: {
    host: process.env.HOST ?? "0.0.0.0",
    port: Number(process.env.PORT ?? 3001),
  },
  dynamodb: {
    region: process.env.AWS_REGION ?? "us-east-1",
    endpoint: process.env.DYNAMODB_ENDPOINT ?? "http://localhost:8000",
    accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? "local",
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? "local",
  },
  auth: {
    issuer: authIssuer,
    audience: authAudience,
    jwksUrl: authJwksUrl,
    allowedAlgorithms: ["RS256"] as const,
  },
};

// #endregion

// #region DynamoDB table names

/**
 * Canonical table names used by the local auction-engine prototype.
 */
export const TABLE_NAMES = {
  auctionState: "AuctionStateTable",
  bidLog: "BidLogTable",
  connectionRegistry: "ConnectionRegistryTable",
  autoBidConfig: "AutoBidConfigTable",
} as const;

// #endregion

// #region DynamoDB table definitions

/**
 * Table definitions used to create the local DynamoDB tables required
 * by the auction engine prototype.
 */
export const TABLE_DEFINITIONS: CreateTableCommandInput[] = [
  {
    TableName: TABLE_NAMES.auctionState,
    BillingMode: "PAY_PER_REQUEST",
    AttributeDefinitions: [
      { AttributeName: "pk", AttributeType: "S" },
      { AttributeName: "sk", AttributeType: "S" }
    ],
    KeySchema: [
      { AttributeName: "pk", KeyType: "HASH" },
      { AttributeName: "sk", KeyType: "RANGE" }
    ],
  },
  {
    TableName: TABLE_NAMES.bidLog,
    BillingMode: "PAY_PER_REQUEST",
    AttributeDefinitions: [
      { AttributeName: "pk", AttributeType: "S" },
      { AttributeName: "sk", AttributeType: "S" },
    ],
    KeySchema: [
      { AttributeName: "pk", KeyType: "HASH" },
      { AttributeName: "sk", KeyType: "RANGE" },
    ],
  },
  {
    TableName: TABLE_NAMES.connectionRegistry,
    BillingMode: "PAY_PER_REQUEST",
    AttributeDefinitions: [
      { AttributeName: "pk", AttributeType: "S" },
      { AttributeName: "sk", AttributeType: "S" },
    ],
    KeySchema: [
      { AttributeName: "pk", KeyType: "HASH" },
      { AttributeName: "sk", KeyType: "RANGE" },
    ],
  },
  {
    TableName: TABLE_NAMES.autoBidConfig,
    BillingMode: "PAY_PER_REQUEST",
    AttributeDefinitions: [
      { AttributeName: "pk", AttributeType: "S" },
      { AttributeName: "sk", AttributeType: "S" },
    ],
    KeySchema: [
      { AttributeName: "pk", KeyType: "HASH" },
      { AttributeName: "sk", KeyType: "RANGE" },
    ],
  },
];

// #endregion

// #region DynamoDB clients

/**
 * Low-level DynamoDB client used for table management and persistence calls.
 */
export const dynamoDbClient = new DynamoDBClient({
  region: env.dynamodb.region,
  endpoint: env.dynamodb.endpoint,
  credentials: {
    accessKeyId: env.dynamodb.accessKeyId,
    secretAccessKey: env.dynamodb.secretAccessKey,
  },
});

/**
 * Higher-level DynamoDB document client used by repositories for
 * reading and writing plain JavaScript objects.
 */
export const dynamoDbDocumentClient = DynamoDBDocumentClient.from(
  dynamoDbClient,
  {
    marshallOptions: {
      removeUndefinedValues: true,
    },
  },
);

// #endregion
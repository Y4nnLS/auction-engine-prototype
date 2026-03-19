/**
 * Generic JSON-like object shape used when validating unknown payloads.
 */
export type JsonObject = Record<string, unknown>;

/**
 * Returns true when the provided value is a non-null object.
 *
 * This is useful as a first defensive check before reading fields
 * from JSON-parsed input coming from external clients.
 */
export function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null;
}

/**
 * Normalizes a possibly-invalid array of strings by:
 * - ignoring non-string values
 * - trimming whitespace
 * - removing empty values
 * - removing duplicates while preserving first occurrence order
 */
export function normalizeStringArray(values: unknown): string[] {
  if (!Array.isArray(values)) {
    return [];
  }

  return Array.from(
    new Set(
      values
        .filter((value): value is string => typeof value === "string")
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  );
}

/**
 * Splits an array into chunks with the provided maximum size.
 *
 * This is mainly useful for batch APIs such as DynamoDB BatchWrite,
 * which have per-request item limits.
 */
export function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];

  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }

  return chunks;
}
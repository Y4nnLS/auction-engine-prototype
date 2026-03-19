import crypto from "node:crypto";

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

export function pemToJwk(pem: string, kid: string) {
  const keyObject = crypto.createPublicKey(pem);
  const jwk = keyObject.export({ format: "jwk" }) as JsonWebKey;

  return {
    kty: jwk.kty,
    n: jwk.n,
    e: jwk.e,
    kid,
    use: "sig",
    alg: "RS256",
  };
}
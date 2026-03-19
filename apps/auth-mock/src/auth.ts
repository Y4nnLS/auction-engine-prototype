import crypto from "node:crypto";
import jwt from "jsonwebtoken";

import { audience, keyId, publicIssuer } from "./config.js";
import { normalizeStringArray, pemToJwk } from "./utils.js";

export type IssueTokenBody = {
  bidderId?: string;
  principalId?: string;
  dealerIds?: string[];
  auctionIds?: string[];
  scopes?: string[];
  expiresInSeconds?: number;
};

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const publicKeyPem = publicKey.export({
  type: "spki",
  format: "pem",
}) as string;

const privateKeyPem = privateKey.export({
  type: "pkcs8",
  format: "pem",
}) as string;

export const publicJwk = pemToJwk(publicKeyPem, keyId);

export function issueToken(body?: IssueTokenBody) {
  const bidderId = body?.bidderId?.trim() || "u_bidder_1";
  const principalId = body?.principalId?.trim() || bidderId;
  const dealerIds = normalizeStringArray(body?.dealerIds);
  const auctionIds = normalizeStringArray(body?.auctionIds);
  const scopes = normalizeStringArray(body?.scopes);
  const expiresInSeconds = Number(body?.expiresInSeconds ?? 3600);

  const nowInSeconds = Math.floor(Date.now() / 1000);

  const payload = {
    bidderId,
    principalId,
    dealerIds,
    auctionIds,
    scope: scopes,
  };

  const token = jwt.sign(payload, privateKeyPem, {
    algorithm: "RS256",
    keyid: keyId,
    issuer: publicIssuer,
    audience,
    subject: principalId,
    expiresIn: expiresInSeconds,
    notBefore: 0,
  });

  return {
    token,
    tokenType: "Bearer",
    issuer: publicIssuer,
    audience,
    claims: {
      ...payload,
      iss: publicIssuer,
      aud: audience,
      sub: principalId,
      iat: nowInSeconds,
      nbf: nowInSeconds,
      exp: nowInSeconds + expiresInSeconds,
    },
  };
}
import Fastify from "fastify";
import cors from "@fastify/cors";

import { issueToken, publicJwk, type IssueTokenBody } from "./auth.js";
import { audience, host, port, publicIssuer } from "./config.js";

const app = Fastify({
  logger: true,
});

await app.register(cors, {
  origin: true,
  methods: ["GET", "POST", "OPTIONS"],
});

app.get("/health", async () => {
  return {
    service: "auth-mock",
    status: "ok",
    issuer: publicIssuer,
    audience,
  };
});

app.get("/.well-known/openid-configuration", async () => {
  return {
    issuer: publicIssuer,
    jwks_uri: `${publicIssuer}/.well-known/jwks.json`,
    token_endpoint: `${publicIssuer}/issue-token`,
  };
});

app.get("/.well-known/jwks.json", async () => {
  return {
    keys: [publicJwk],
  };
});

app.post<{ Body: IssueTokenBody }>("/issue-token", async (request) => {
  return issueToken(request.body);
});

await app.listen({ port, host });

console.log(`Auth Mock running on ${publicIssuer}`);
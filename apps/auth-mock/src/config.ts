export const port = Number(process.env.PORT ?? 3002);
export const host = process.env.HOST ?? "0.0.0.0";
export const publicIssuer = process.env.PUBLIC_ISSUER ?? `http://localhost:${port}`;
export const audience = process.env.AUTH_AUDIENCE ?? "auction-engine";
export const keyId = process.env.JWT_KID ?? "auth-mock-key-1";
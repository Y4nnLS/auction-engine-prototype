const LOCAL_ENGINE_BASE_URL =
  process.env.ENGINE_BASE_URL ?? "http://127.0.0.1:3001";
const LOCAL_AUTH_BASE_URL =
  process.env.AUTH_BASE_URL ?? "http://127.0.0.1:3002";

async function check(url: string): Promise<void> {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Health check failed: ${url} -> ${response.status}`);
  }

  const json = await response.json();

  console.log(`OK: ${url}`);
  console.log(JSON.stringify(json, null, 2));
}

async function main(): Promise<void> {
  await check(`${LOCAL_ENGINE_BASE_URL}/health`);
  await check(`${LOCAL_ENGINE_BASE_URL}/health/dynamodb`);
  await check(`${LOCAL_AUTH_BASE_URL}/health`);
  await check(`${LOCAL_AUTH_BASE_URL}/.well-known/openid-configuration`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

export {};
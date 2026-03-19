import { execSync } from "node:child_process";

function run(command: string): void {
  execSync(command, {
    stdio: "inherit",
  });
}

try {
  run("pnpm reset:tables");
  run("pnpm seed");
} catch (error) {
  console.error(error);
  process.exit(1);
}

export {};
// Writes src/generated/abis.ts from the Foundry build output, so every ABI the indexer uses
// comes from the contracts themselves. Run `forge build` in contracts/ first.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const out = resolve(root, process.env.CONTRACTS_OUT ?? "../contracts/out");

const contracts: Record<string, [file: string, name: string]> = {
  marketFactoryAbi: ["MarketFactory.sol", "MarketFactory"],
  perpMarketAbi: ["PerpMarket.sol", "PerpMarket"],
  priceAdapterAbi: ["IPriceAdapter.sol", "IPriceAdapter"],
  runeLauncherAbi: ["RuneLauncher.sol", "RuneLauncher"],
};

let source = "// Written by scripts/abis.ts from the Foundry build output. Do not edit.\n";
for (const [exportName, [file, name]] of Object.entries(contracts)) {
  const path = join(out, file, `${name}.json`);
  let artifact: { abi?: unknown };
  try {
    artifact = JSON.parse(readFileSync(path, "utf8")) as { abi?: unknown };
  } catch {
    process.stderr.write(`Missing build output ${file}/${name}.json: run forge build in contracts/\n`);
    process.exit(1);
  }
  if (!Array.isArray(artifact.abi)) {
    process.stderr.write(`No ABI in ${file}/${name}.json\n`);
    process.exit(1);
  }
  source += `\nexport const ${exportName} = ${JSON.stringify(artifact.abi, null, 2)} as const;\n`;
}

mkdirSync(join(root, "src", "generated"), { recursive: true });
writeFileSync(join(root, "src", "generated", "abis.ts"), source);

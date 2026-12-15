// Writes the ABIs the keeper uses from the Foundry build output (contracts/out) into src/abi/,
// so no ABI is ever typed by hand. Run `forge build` in contracts/ first.
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const keeperDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(keeperDir, "..", "contracts", "out");
const abiDir = join(keeperDir, "src", "abi");

const contracts = [
  ["MarketFactory", "marketFactoryAbi"],
  ["PerpMarket", "perpMarketAbi"],
  ["CappedPriceAdapter", "priceAdapterAbi"],
  // Testnet only, for demo price moves.
  ["TestUSDC", "testDollarAbi"],
  ["TestTokenLauncher", "testTokenLauncherAbi"],
  // Testnet only: the rune launcher, whose minted-out runes the keeper seals and opens.
  ["RuneLauncher", "runeLauncherAbi"],
];

mkdirSync(abiDir, {recursive: true});
const exports = [];
for (const [name, constName] of contracts) {
  const file = join(outDir, `${name}.sol`, `${name}.json`);
  let artifact;
  try {
    artifact = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    process.stderr.write(`Missing ${name} build output. Run forge build in contracts/ first.\n`);
    process.exit(1);
  }
  const body =
    `// Written by scripts/gen-abis.mjs from the Foundry build output. Do not edit.\n` +
    `export const ${constName} = ${JSON.stringify(artifact.abi, null, 2)} as const;\n`;
  writeFileSync(join(abiDir, `${name}.ts`), body);
  exports.push(`export {${constName}} from "./${name}.js";`);
}
writeFileSync(join(abiDir, "index.ts"), exports.join("\n") + "\n");

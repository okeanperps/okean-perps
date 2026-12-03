/**
 * Local chain for integration tests: starts anvil, funds a random key made at runtime, and
 * deploys contracts from the Foundry build output. There is no DEX on anvil, so the pool and
 * DEX factory are the contracts' own test mocks; everything else is the real contract.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  defineChain,
  getAddress,
  http,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const OUT = new URL("../../../contracts/out/", import.meta.url);

export function artifact(file: string, name = file): { abi: Abi; bytecode: Hex } {
  const json = JSON.parse(readFileSync(new URL(`${file}.sol/${name}.json`, OUT), "utf8"));
  return { abi: json.abi as Abi, bytecode: json.bytecode.object as Hex };
}

/** One funded account with a random key made at runtime. */
export interface Signer {
  account: ReturnType<typeof privateKeyToAccount>;
  deploy(file: string, args?: readonly unknown[]): Promise<Address>;
  write(address: Address, abi: Abi, functionName: string, args?: readonly unknown[]): Promise<void>;
}

/** The chain, used through the account that deploys; newSigner() adds more accounts. */
export interface LocalChain extends Signer {
  url: string;
  publicClient: PublicClient;
  newSigner(): Promise<Signer>;
  read<T>(address: Address, abi: Abi, functionName: string, args?: readonly unknown[]): Promise<T>;
  increaseTime(seconds: number): Promise<void>;
  stop(): void;
}

async function waitUntilUp(url: string, child: ChildProcess) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error("anvil exited before it started");
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      });
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("anvil did not start");
}

export async function startChain(): Promise<LocalChain> {
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const url = `http://127.0.0.1:${port}`;
  const child = spawn("anvil", ["--port", String(port), "--silent"], { stdio: "ignore" });
  try {
    await waitUntilUp(url, child);
  } catch (error) {
    child.kill();
    throw error;
  }

  const chain = defineChain({
    id: 31337,
    name: "Local test chain",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [url] } },
  });
  const transport = http(url);
  const publicClient = createPublicClient({ chain, transport }) as PublicClient;
  const test = createTestClient({ chain, transport, mode: "anvil" });

  async function confirm(hash: Hex) {
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`transaction ${hash} reverted`);
    return receipt;
  }

  async function newSigner(): Promise<Signer> {
    const account = privateKeyToAccount(generatePrivateKey());
    const wallet = createWalletClient({ chain, transport, account });
    await test.setBalance({ address: account.address, value: 10n ** 21n });
    return {
      account,
      async deploy(file, args = []) {
        const { abi, bytecode } = artifact(file);
        const receipt = await confirm(await wallet.deployContract({ abi, bytecode, args }));
        return getAddress(receipt.contractAddress!);
      },
      async write(address, abi, functionName, args = []) {
        const { request } = await publicClient.simulateContract({
          address,
          abi,
          functionName,
          args,
          account,
        });
        await confirm(await wallet.writeContract(request));
      },
    };
  }

  const deployer = await newSigner();
  return {
    ...deployer,
    url,
    publicClient,
    newSigner,
    async read<T>(address: Address, abi: Abi, functionName: string, args: readonly unknown[] = []) {
      return (await publicClient.readContract({ address, abi, functionName, args })) as T;
    },
    async increaseTime(seconds) {
      await test.increaseTime({ seconds });
      await test.mine({ blocks: 1 });
    },
    stop() {
      child.kill();
    },
  };
}

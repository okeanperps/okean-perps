import { erc20Abi, getAddress, type Address, type PublicClient } from "viem";
import { marketFactoryAbi } from "@/generated/abis";
import type { MarginToken } from "./marginToken";

/** The margin token `factory` names, with the symbol and decimals the token reports. */
export async function readMarginToken(
  client: PublicClient,
  factory: Address,
): Promise<MarginToken> {
  const address = await client.readContract({
    address: factory,
    abi: marketFactoryAbi,
    functionName: "usdc",
  });
  const token = { address: getAddress(address), abi: erc20Abi } as const;
  const [symbol, decimals] = await Promise.all([
    client.readContract({ ...token, functionName: "symbol" }),
    client.readContract({ ...token, functionName: "decimals" }),
  ]);
  return { address: token.address, symbol, decimals };
}

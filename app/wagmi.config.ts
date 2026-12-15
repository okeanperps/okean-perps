import { defineConfig } from "@wagmi/cli";
import { foundry } from "@wagmi/cli/plugins";

// ABIs come from the Foundry build output in contracts/out; run `forge build` there first.
export default defineConfig({
  out: "src/generated/abis.ts",
  plugins: [
    foundry({
      project: "../contracts",
      forge: { build: false },
      include: [
        "MarketFactory.sol/MarketFactory.json",
        "PerpMarket.sol/PerpMarket.json",
        "PoolTwapAdapter.sol/PoolTwapAdapter.json",
        "TestUSDC.sol/TestUSDC.json",
        "TestTokenLauncher.sol/TestTokenLauncher.json",
        "RuneLauncher.sol/RuneLauncher.json",
        "IUniswapV3Factory.sol/IUniswapV3Factory.json",
        "IUniswapV3PoolLaunch.sol/IUniswapV3PoolLaunch.json",
        "IUniswapV3PoolTicks.sol/IUniswapV3PoolTicks.json",
        "IERC20Metadata.sol/IERC20Metadata.json",
      ],
    }),
  ],
});

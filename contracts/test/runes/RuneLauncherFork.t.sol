// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Deployments} from "../../script/Deployments.sol";
import {IMarketFactory} from "../../src/factory/IMarketFactory.sol";
import {PerpMarket} from "../../src/market/PerpMarket.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {PoolTwapAdapter} from "../../src/pricing/PoolTwapAdapter.sol";
import {IRuneLauncher} from "../../src/runes/IRuneLauncher.sol";
import {RuneLauncher} from "../../src/runes/RuneLauncher.sol";

/// @notice A rune from etch to an open market and forwarded creator fees, on a local fork of a
///         testnet's live market factory and Uniswap v3 deployment. Runs only when
///         RUNE_FORK_RPC_URL names a testnet RPC (Elysium testnet or Robinhood Chain testnet);
///         skipped otherwise.
contract RuneLauncherForkTest is Test {
    function test_ForkEtchToOpenMarket() public {
        string memory rpc = vm.envOr("RUNE_FORK_RPC_URL", string(""));
        if (bytes(rpc).length == 0) vm.skip(true);
        vm.createSelectFork(rpc);
        Deployments.Addresses memory d = Deployments.read();
        IMarketFactory factory = IMarketFactory(d.marketFactory);
        IERC20 usdc = factory.usdc();
        RuneLauncher runes = new RuneLauncher(factory);

        address etcher = makeAddr("etcher");
        address minter = makeAddr("minter");
        IRuneLauncher.Terms memory t = IRuneLauncher.Terms({
            amountPerMint: 10e18,
            mintPrice: 10e6,
            mintCap: 2700,
            mintStart: uint64(block.timestamp),
            mintEnd: uint64(block.timestamp + 3 days),
            premineBps: 500,
            maxMintsPerWallet: 0
        });
        vm.prank(etcher);
        uint256 runeId = runes.etch("OKEAN\xe2\x80\xa2FORK", "OKF", t);

        deal(address(usdc), minter, 27_000e6);
        vm.startPrank(minter);
        usdc.approve(address(runes), 27_000e6);
        runes.mint(runeId, 2700);
        vm.stopPrank();
        runes.seal(runeId);

        (IRuneLauncher.Status s, uint256 opensAt) = runes.status(runeId);
        assertEq(uint8(s), uint8(IRuneLauncher.Status.Sealed));
        vm.warp(opensAt);
        address market = runes.openMarket(runeId);
        IRuneLauncher.Rune memory r = runes.rune(runeId);
        assertEq(factory.marketOf(r.pool), market);
        assertEq(factory.info(market).creator, r.creator);
        assertEq(uint8(factory.info(market).tier), uint8(MarketTiers.Tier.Guarded));
        assertEq(PerpMarket(market).creatorStake(), r.stake);
        assertEq(usdc.balanceOf(address(runes)), 0);

        // A trade pays the creator's fee share; it reaches the etcher.
        vm.warp(block.timestamp + 5 minutes);
        PoolTwapAdapter(address(PerpMarket(market).adapter())).update();
        address trader = makeAddr("trader");
        deal(address(usdc), trader, 500e6);
        vm.startPrank(trader);
        usdc.approve(market, 500e6);
        PerpMarket(market).depositMargin(500e6);
        PerpMarket(market).trade(100e18, type(uint256).max);
        vm.stopPrank();
        uint256 owed = PerpMarket(market).creatorFeesOwed();
        assertGt(owed, 0);
        vm.prank(etcher);
        assertEq(runes.claimCreatorFees(runeId), owed);
        assertEq(usdc.balanceOf(etcher), owed);
    }
}

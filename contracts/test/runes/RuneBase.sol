// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MarketTiers} from "../../src/market/MarketTiers.sol";
import {IRuneLauncher} from "../../src/runes/IRuneLauncher.sol";
import {RuneLauncher} from "../../src/runes/RuneLauncher.sol";
import {RuneToken} from "../../src/runes/RuneToken.sol";
import {RealUniswapBase} from "../utils/RealUniswapBase.sol";

/// @notice The rune launcher on our market factory and the official Uniswap v3 contracts.
abstract contract RuneBase is RealUniswapBase {
    RuneLauncher internal runes;
    address internal etcher = makeAddr("etcher");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    function setUp() public virtual override {
        super.setUp();
        runes = new RuneLauncher(factory);
    }

    /// 2,700 mints of 10 tokens at 10 dollars: a 27,000-dollar raise, one dollar a token.
    function _terms() internal view returns (IRuneLauncher.Terms memory) {
        return IRuneLauncher.Terms({
            amountPerMint: 10e18,
            mintPrice: 10e6,
            mintCap: 2700,
            mintStart: uint64(block.timestamp),
            mintEnd: uint64(block.timestamp + 3 days),
            premineBps: 500,
            maxMintsPerWallet: 0
        });
    }

    function _etch(string memory name, IRuneLauncher.Terms memory t) internal returns (uint256) {
        vm.prank(etcher);
        return runes.etch(name, "OKP", t);
    }

    function _etch() internal returns (uint256) {
        return _etch("OKEAN\xe2\x80\xa2PERPS", _terms());
    }

    /// `who` buys `count` mints, with exactly the dollars and allowance they cost.
    function _mint(address who, uint256 runeId, uint256 count) internal {
        uint256 cost = count * runes.rune(runeId).terms.mintPrice;
        deal(address(usdc), who, usdc.balanceOf(who) + cost);
        vm.startPrank(who);
        usdc.approve(address(runes), cost);
        runes.mint(runeId, count);
        vm.stopPrank();
    }

    /// A rune minted out by alice and sealed.
    function _sealed() internal returns (uint256 runeId) {
        runeId = _etch();
        _mint(alice, runeId, runes.rune(runeId).terms.mintCap);
        runes.seal(runeId);
    }

    /// A sealed rune whose market is open.
    function _open() internal returns (uint256 runeId, address market) {
        runeId = _sealed();
        vm.warp(block.timestamp + _guarded().minPoolAge);
        market = runes.openMarket(runeId);
    }

    function _token(uint256 runeId) internal view returns (RuneToken) {
        return RuneToken(runes.rune(runeId).token);
    }

    function _guarded() internal pure returns (MarketTiers.Params memory) {
        return MarketTiers.params(MarketTiers.Tier.Guarded);
    }

    /// Dollars the launcher holds for every rune together.
    function _heldTotal() internal view returns (uint256 total) {
        for (uint256 i = 1; i <= runes.runeCount(); ++i) {
            total += runes.rune(i).usdcHeld;
        }
    }

    function _balance(address who) internal view returns (uint256) {
        return IERC20(address(usdc)).balanceOf(who);
    }
}

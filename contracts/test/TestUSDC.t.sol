// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {TestUSDC} from "../src/test-tokens/TestUSDC.sol";

contract TestUSDCTest is Test {
    TestUSDC internal token;
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    event FaucetClaimed(address indexed account, uint256 amount);

    function setUp() public {
        vm.warp(1_800_000_000);
        token = new TestUSDC();
    }

    function test_Metadata() public view {
        assertEq(token.name(), "Test USD Coin");
        assertEq(token.symbol(), "tUSDC");
        assertEq(token.decimals(), 6);
    }

    /// The deployer's one seed is the whole supply at deployment, and covers three demo
    /// launches of 21,000 with their 2,000 Guarded stakes.
    function test_DeployerSeed() public {
        assertEq(token.DEPLOYER_SEED(), 69_000e6);
        assertEq(token.totalSupply(), token.DEPLOYER_SEED());
        assertEq(token.balanceOf(address(this)), token.DEPLOYER_SEED());

        address deployer = makeAddr("deployer");
        vm.prank(deployer);
        TestUSDC fresh = new TestUSDC();
        assertEq(fresh.balanceOf(deployer), 69_000e6);
        assertEq(fresh.totalSupply(), 69_000e6);
    }

    /// One claim covers a test-token launch (21,000) and its Guarded stake (2,000).
    function test_FaucetAmount() public view {
        assertEq(token.FAUCET_AMOUNT(), 25_000e6);
    }

    function test_ClaimMintsFaucetAmount() public {
        vm.expectEmit(true, false, false, true);
        emit FaucetClaimed(alice, token.FAUCET_AMOUNT());
        vm.prank(alice);
        token.claim();

        assertEq(token.balanceOf(alice), 25_000e6);
        assertEq(token.totalSupply(), token.DEPLOYER_SEED() + 25_000e6);
        assertEq(token.lastClaimAt(alice), block.timestamp);
    }

    function test_SecondClaimBeforeCooldownReverts() public {
        vm.prank(alice);
        token.claim();
        uint256 availableAt = block.timestamp + token.FAUCET_COOLDOWN();

        vm.warp(availableAt - 1);
        vm.expectRevert(abi.encodeWithSelector(TestUSDC.FaucetCooldown.selector, availableAt));
        vm.prank(alice);
        token.claim();
    }

    function test_ClaimAgainAfterCooldown() public {
        vm.prank(alice);
        token.claim();
        vm.warp(block.timestamp + token.FAUCET_COOLDOWN());
        vm.prank(alice);
        token.claim();
        assertEq(token.balanceOf(alice), 50_000e6);
    }

    function test_CooldownIsPerAddress() public {
        vm.prank(alice);
        token.claim();
        vm.prank(bob);
        token.claim();
        assertEq(token.balanceOf(bob), 25_000e6);
    }

    function test_NextClaimAt() public {
        assertEq(token.nextClaimAt(alice), 0);
        vm.prank(alice);
        token.claim();
        uint256 availableAt = block.timestamp + token.FAUCET_COOLDOWN();
        assertEq(token.nextClaimAt(alice), availableAt);
        vm.warp(availableAt);
        assertEq(token.nextClaimAt(alice), 0);
    }

    function testFuzz_ClaimsNeverExceedOnePerCooldown(uint8 attempts, uint32 step) public {
        attempts = uint8(bound(attempts, 1, 50));
        uint256 claims;
        for (uint256 i; i < attempts; ++i) {
            vm.prank(alice);
            try token.claim() {
                ++claims;
            } catch {}
            vm.warp(block.timestamp + uint256(step));
        }
        uint256 elapsed = uint256(attempts - 1) * uint256(step);
        uint256 maxClaims = elapsed / token.FAUCET_COOLDOWN() + 1;
        assertLe(claims, maxClaims);
        assertEq(token.balanceOf(alice), claims * token.FAUCET_AMOUNT());
    }

    function testFuzz_TransferConservesSupply(uint256 amount) public {
        vm.prank(alice);
        token.claim();
        amount = bound(amount, 0, token.FAUCET_AMOUNT());

        vm.prank(alice);
        assertTrue(token.transfer(bob, amount));

        assertEq(
            token.balanceOf(alice) + token.balanceOf(bob),
            token.totalSupply() - token.DEPLOYER_SEED()
        );
        assertEq(token.balanceOf(bob), amount);
    }
}

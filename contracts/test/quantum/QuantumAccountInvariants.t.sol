// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPerpMarket} from "../../src/market/IPerpMarket.sol";
import {IMarketVault} from "../../src/market/IMarketVault.sol";
import {PerpMarket} from "../../src/market/PerpMarket.sol";
import {PoolTwapAdapter} from "../../src/pricing/PoolTwapAdapter.sol";
import {QuantumAccount} from "../../src/quantum/QuantumAccount.sol";
import {OqaSigner} from "./OqaSigner.sol";
import {QuantumBase} from "./QuantumBase.sol";

/// @notice Plays the account's signer, its everyday key, strangers and replayers against one
///         quantum account on two live markets, and counts every break of the account's rules.
contract QuantumHandler is Test {
    /// Real keys per tree here; the handler rotates on the last one.
    uint256 internal constant REAL = 6;
    uint256 internal constant GAS = 200_000;

    QuantumAccount public account;
    OqaSigner public signer;
    IERC20 public usdc;
    PerpMarket[2] public markets;
    address public everydayKey;
    address[] public watched;

    struct Signed {
        address target;
        uint256 value;
        bytes data;
        bytes pqSig;
    }

    Signed[] internal history;
    uint256 public tree;
    mapping(uint256 tree => mapping(uint256 leaf => bool)) public accepted;
    uint256 public acceptedThisTree;
    mapping(uint256 day => uint256) public depositedOn;

    uint256 public doubleAccepts;
    uint256 public replaysAccepted;
    uint256 public forgeriesAccepted;
    uint256 public everydayOutflows;
    uint256 public strangerSuccesses;
    uint256 public capBreaks;
    uint256 public notAllowedSuccesses;
    uint256 public everydaySuccesses;
    string public firstBreak;

    constructor(
        QuantumAccount account_,
        OqaSigner signer_,
        IERC20 usdc_,
        PerpMarket[2] memory markets_,
        address everydayKey_,
        address[] memory watched_
    ) {
        account = account_;
        signer = signer_;
        usdc = usdc_;
        markets = markets_;
        everydayKey = everydayKey_;
        watched = watched_;
    }

    // ------------------------------------------------------------------ signed calls

    /// The signer sends tokens or native out, now and then a call that fails.
    function execTransfer(uint256 toSeed, uint256 amount, bool native) external {
        if (_mustRotate()) return _rotate();
        address to = watched[toSeed % watched.length];
        (address target, uint256 value, bytes memory data) = native
            ? (to, bound(amount, 0, 0.2 ether), bytes(""))
            : (address(usdc), 0, abi.encodeCall(IERC20.transfer, (to, bound(amount, 0, 2000e6))));
        _execute(target, value, data);
    }

    /// The signer changes the daily cap.
    function execSetCap(uint256 cap) external {
        if (_mustRotate()) return _rotate();
        _execute(
            address(account),
            0,
            abi.encodeCall(QuantumAccount.setDailyCap, (bound(cap, 1000e6, 20_000e6)))
        );
    }

    /// The signer allows or disallows one of the markets.
    function execAllow(uint256 which, bool allow) external {
        if (_mustRotate()) return _rotate();
        address m = address(markets[which % 2]);
        _execute(
            address(account),
            0,
            allow
                ? abi.encodeCall(QuantumAccount.allowMarket, (m))
                : abi.encodeCall(QuantumAccount.disallowMarket, (m))
        );
    }

    /// Anyone sends again a signature that was already accepted.
    function replay(uint256 i) external {
        if (history.length == 0) return;
        Signed memory s = history[i % history.length];
        try account.execute(s.target, s.value, s.data, GAS, s.pqSig) {
            ++replaysAccepted;
            _break("replay accepted");
        } catch {}
    }

    /// Anyone sends a valid signature with one word changed, for the next leaf.
    function forge(uint256 word, bytes32 flip, uint256 amount) external {
        if (flip == 0 || _mustRotate()) return;
        bytes memory data = abi.encodeCall(IERC20.transfer, (watched[0], bound(amount, 0, 1e6)));
        uint256 leaf = account.nextLeaf();
        bytes memory pqSig = signer.sign(leaf, account.digest(leaf, address(usdc), 0, GAS, data));
        word = bound(word, 1, 77);
        assembly {
            let at := add(add(pqSig, 32), mul(word, 32))
            mstore(at, xor(mload(at), flip))
        }
        try account.execute(address(usdc), 0, data, GAS, pqSig) {
            ++forgeriesAccepted;
            _break("forgery accepted");
        } catch {}
    }

    // ------------------------------------------------------------------ everyday key

    /// The everyday key tries allowed and forbidden calls; every call by it is checked for
    /// money leaving the account and the markets, and for the daily cap.
    function everydayAct(uint256 fnSeed, uint256 mSeed, uint256 amount, int256 size) external {
        _updatePrices();
        (address target, bytes memory data) = _everydayPayload(fnSeed, mSeed, amount, size);
        uint256[] memory before = _watchedBalances();
        uint256 pooled = _pooled();
        uint256 native = address(account).balance;
        uint256 spentBefore = account.spentToday();
        bool allowed = account.isMarketAllowed(address(markets[mSeed % 2]));

        vm.prank(everydayKey);
        try account.everyday(target, data) {
            ++everydaySuccesses;
            if (!allowed) {
                ++notAllowedSuccesses;
                _break("everyday on a market not allowed");
            }
        } catch {}

        uint256[] memory afterwards = _watchedBalances();
        for (uint256 i; i < before.length; ++i) {
            if (afterwards[i] != before[i]) {
                ++everydayOutflows;
                _break("everyday moved money to an outside address");
            }
            if (usdc.allowance(address(account), watched[i]) != 0) {
                ++everydayOutflows;
                _break("everyday gave an outside address an allowance");
            }
        }
        if (_pooled() != pooled || address(account).balance != native) {
            ++everydayOutflows;
            _break("everyday moved money out of the account and markets");
        }
        uint256 spent = account.spentToday();
        if (spent != spentBefore) {
            depositedOn[block.timestamp / 1 days] += spent - spentBefore;
            if (spent > account.dailyCap()) {
                ++capBreaks;
                _break("deposits went past the daily cap");
            }
        }
    }

    /// Someone other than the everyday key calls everyday.
    function strangerAct(uint256 who, uint256 fnSeed, uint256 mSeed, uint256 amount) external {
        (address target, bytes memory data) = _everydayPayload(fnSeed, mSeed, amount, 1e18);
        address caller = watched[who % watched.length];
        if (caller == everydayKey) return;
        vm.prank(caller);
        try account.everyday(target, data) {
            ++strangerSuccesses;
            _break("everyday by someone else");
        } catch {}
    }

    /// Time passes, sometimes past a UTC midnight or a withdrawal cooldown.
    function warp(uint256 secs) external {
        vm.warp(vm.getBlockTimestamp() + bound(secs, 1, secs % 5 == 0 ? 30 hours : 20 minutes));
        _updatePrices();
    }

    // ------------------------------------------------------------------ internals

    function _execute(address target, uint256 value, bytes memory data) internal {
        uint256 leaf = account.nextLeaf();
        bytes memory pqSig = signer.sign(leaf, account.digest(leaf, target, value, GAS, data));
        try account.execute(target, value, data, GAS, pqSig) {
            if (accepted[tree][leaf]) {
                ++doubleAccepts;
                _break("leaf accepted twice");
            }
            accepted[tree][leaf] = true;
            ++acceptedThisTree;
            history.push(Signed(target, value, data, pqSig));
        } catch {}
    }

    function _mustRotate() internal view returns (bool) {
        return account.nextLeaf() == REAL - 1;
    }

    /// The last real key installs a new tree, with a new secret seed.
    function _rotate() internal {
        uint256[] memory real = new uint256[](REAL);
        for (uint256 i; i < REAL; ++i) {
            real[i] = i;
        }
        OqaSigner next = new OqaSigner(
            keccak256(abi.encode("secret", tree + 1)),
            keccak256(abi.encode("public", tree + 1)),
            real
        );
        _execute(
            address(account),
            0,
            abi.encodeCall(QuantumAccount.rotate, (next.pubSeed(), next.root()))
        );
        if (account.root() == next.root()) {
            signer = next;
            ++tree;
            acceptedThisTree = 0;
        }
    }

    function _everydayPayload(uint256 fnSeed, uint256 mSeed, uint256 amount, int256 size)
        internal
        view
        returns (address, bytes memory)
    {
        address m = address(markets[mSeed % 2]);
        address outside = watched[mSeed % watched.length];
        // Mostly amounts the cap allows, sometimes more than it.
        amount = fnSeed % 3 == 0 ? bound(amount, 0, 12_000e6) : bound(amount, 0, 3000e6);
        uint256 fn = fnSeed % 14;
        if (fn == 0) return (address(usdc), abi.encodeCall(IERC20.approve, (m, amount)));
        if (fn == 1) return (m, abi.encodeCall(IPerpMarket.depositMargin, (amount)));
        if (fn == 2) return (m, abi.encodeCall(IPerpMarket.withdrawMargin, (amount)));
        if (fn == 3) {
            size = bound(size, -500e18, 500e18);
            return (m, abi.encodeCall(IPerpMarket.trade, (size, size > 0 ? type(uint256).max : 0)));
        }
        if (fn == 4) {
            return (m, abi.encodeCall(IPerpMarket.close, (fnSeed % 2 == 0 ? 0 : type(uint256).max)));
        }
        if (fn == 5) return (m, abi.encodeCall(IPerpMarket.settleFunding, (address(account))));
        if (fn == 6) return (m, abi.encodeCall(IMarketVault.depositLiquidity, (amount)));
        if (fn == 7) {
            uint256 shares = IMarketVault(m).sharesOf(address(account));
            return (m, abi.encodeCall(IMarketVault.requestWithdrawal, (bound(amount, 0, shares))));
        }
        if (fn == 8) return (m, abi.encodeCall(IMarketVault.withdrawLiquidity, ()));
        // Forbidden: a way out for the money, for each kind of target.
        if (fn == 9) return (address(usdc), abi.encodeCall(IERC20.transfer, (outside, amount)));
        if (fn == 10) return (address(usdc), abi.encodeCall(IERC20.approve, (outside, amount)));
        if (fn == 11) {
            return (
                address(usdc),
                abi.encodeCall(IERC20.transferFrom, (address(account), outside, amount))
            );
        }
        if (fn == 12) return (m, abi.encodeCall(IPerpMarket.liquidate, (address(account))));
        return (outside, abi.encodeCall(IPerpMarket.depositMargin, (amount)));
    }

    function _watchedBalances() internal view returns (uint256[] memory b) {
        b = new uint256[](watched.length);
        for (uint256 i; i < watched.length; ++i) {
            b[i] = usdc.balanceOf(watched[i]) + watched[i].balance;
        }
    }

    /// USDC held by the account and the two markets together.
    function _pooled() internal view returns (uint256) {
        return usdc.balanceOf(address(account)) + usdc.balanceOf(address(markets[0]))
            + usdc.balanceOf(address(markets[1]));
    }

    function _updatePrices() internal {
        PoolTwapAdapter(address(markets[0].adapter())).update();
        PoolTwapAdapter(address(markets[1].adapter())).update();
    }

    function _break(string memory what) internal {
        if (bytes(firstBreak).length == 0) firstBreak = what;
    }

    function historyLength() external view returns (uint256) {
        return history.length;
    }
}

/// @notice The quantum account's rules, under any order of calls by its signer, its everyday
///         key, strangers and replayers:
///         1. A leaf is never accepted twice, and nothing but a valid signature for the next
///            leaf is accepted.
///         2. Nothing leaves the account except through execute: the everyday key moves money
///            only between the account and the markets, approves nobody else, and nobody else
///            can use everyday.
///         3. The everyday key's deposits stay within the daily cap.
///         4. The everyday key succeeds only on markets the account has allowed.
/// forge-config: default.invariant.runs = 16
/// forge-config: default.invariant.depth = 64
/// forge-config: ci.invariant.runs = 64
/// forge-config: ci.invariant.depth = 128
/// forge-config: nightly.invariant.runs = 256
/// forge-config: nightly.invariant.depth = 256
contract QuantumAccountInvariantsTest is QuantumBase {
    QuantumHandler internal handler;

    function setUp() public override {
        super.setUp();
        address[] memory watched = new address[](5);
        (watched[0], watched[1], watched[2], watched[3], watched[4]) =
        (stranger, everydayKey, backer, treasury, address(qFactory));
        // A tree with 6 real keys, as the handler builds on rotation.
        uint256[] memory real = new uint256[](6);
        for (uint256 i; i < 6; ++i) {
            real[i] = i;
        }
        OqaSigner s = new OqaSigner(keccak256("secret 0"), keccak256("public 0"), real);
        account = QuantumAccount(
            payable(qFactory.createAccount(everydayKey, s.pubSeed(), s.root(), CAP))
        );
        deal(address(usdc), address(account), 1_000_000e6);
        vm.deal(address(account), 10 ether);
        // Unlimited allowances to both markets, as if granted through execute: deposits still
        // count against the cap.
        vm.startPrank(address(account));
        usdc.approve(address(markets[0]), type(uint256).max);
        usdc.approve(address(markets[1]), type(uint256).max);
        vm.stopPrank();
        allowMarkets(account);
        handler = new QuantumHandler(account, s, usdc, markets, everydayKey, watched);
        targetContract(address(handler));
    }

    function invariant_NoLeafAcceptedTwice() public view {
        assertEq(handler.doubleAccepts(), 0, handler.firstBreak());
        assertEq(handler.replaysAccepted(), 0, handler.firstBreak());
        assertEq(handler.forgeriesAccepted(), 0, handler.firstBreak());
        // Every accepted leaf of the current tree moved nextLeaf by one, and nothing else did.
        assertEq(account.nextLeaf(), handler.acceptedThisTree());
    }

    function invariant_NothingLeavesButExecute() public view {
        assertEq(handler.everydayOutflows(), 0, handler.firstBreak());
        assertEq(handler.strangerSuccesses(), 0, handler.firstBreak());
    }

    function invariant_EverydayOnlyOnAllowedMarkets() public view {
        assertEq(handler.notAllowedSuccesses(), 0, handler.firstBreak());
    }

    function invariant_EverydayWithinDailyCap() public view {
        assertEq(handler.capBreaks(), 0, handler.firstBreak());
        assertEq(account.spentToday(), handler.depositedOn(vm.getBlockTimestamp() / 1 days));
    }
}

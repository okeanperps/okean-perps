// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {RuneNames} from "../../src/runes/RuneNames.sol";

contract RuneNamesHarness {
    function letters(string calldata name) external pure returns (bytes memory) {
        return RuneNames.letters(name);
    }

    function key(string calldata name) external pure returns (bytes32) {
        return RuneNames.key(name);
    }

    function checkSymbol(string calldata symbol) external pure {
        RuneNames.checkSymbol(symbol);
    }
}

/// @notice Rune name and symbol rules.
contract RuneNamesTest is Test {
    RuneNamesHarness internal h = new RuneNamesHarness();

    bytes internal constant SPACER = hex"e280a2";

    function test_ValidNames() public view {
        assertEq(h.letters("A"), bytes("A"));
        assertEq(h.letters("OKEANPERPS"), bytes("OKEANPERPS"));
        assertEq(h.letters("OKEAN\xe2\x80\xa2PERPS"), bytes("OKEANPERPS"));
        assertEq(h.letters("A\xe2\x80\xa2B\xe2\x80\xa2C"), bytes("ABC"));
        assertEq(h.letters("ABCDEFGHIJKLMNOPQRSTUVWXYZ"), bytes("ABCDEFGHIJKLMNOPQRSTUVWXYZ"));
        assertEq(
            h.letters("ABCDEFGHIJKLM\xe2\x80\xa2NOPQRSTUVWXYZ"), bytes("ABCDEFGHIJKLMNOPQRSTUVWXYZ")
        );
    }

    function test_InvalidNames() public {
        string[16] memory bad = [
            "",
            "\xe2\x80\xa2",
            "\xe2\x80\xa2A",
            "A\xe2\x80\xa2",
            "A\xe2\x80\xa2\xe2\x80\xa2B",
            "a",
            "OKEANperps",
            "OKEAN PERPS",
            "OKEAN-PERPS",
            "OKEAN.PERPS",
            "A\xe2\x80B",
            "A\xe2\x80",
            "A\xe2\x80\xa3B",
            "ABCDEFGHIJKLMNOPQRSTUVWXYZA",
            "ABCDEFGHIJKLMNOPQRSTUVWXYZ\xe2\x80\xa2A",
            "A\x00B"
        ];
        for (uint256 i; i < bad.length; ++i) {
            vm.expectRevert(RuneNames.InvalidName.selector);
            h.letters(bad[i]);
        }
    }

    /// Spacers anywhere between two letters never change the name's key, and the letters come
    /// back exactly.
    function testFuzz_SpacersNeverChangeTheKey(uint256 seed, uint256 length, uint256 spacerMask)
        public
        view
    {
        length = bound(length, 1, 26);
        bytes memory plain = new bytes(length);
        bytes memory spaced;
        for (uint256 i; i < length; ++i) {
            plain[i] = bytes1(uint8(0x41 + uint256(keccak256(abi.encode(seed, i))) % 26));
            if (i > 0 && (spacerMask >> i) & 1 == 1) spaced = bytes.concat(spaced, SPACER);
            spaced = bytes.concat(spaced, plain[i]);
        }
        assertEq(h.letters(string(spaced)), plain);
        assertEq(h.key(string(spaced)), h.key(string(plain)));
        assertEq(h.key(string(plain)), keccak256(plain));
    }

    /// Any byte that is not a letter A-Z, anywhere in a name, outside a whole spacer between
    /// letters, is refused.
    function testFuzz_AnyOtherByteIsRefused(uint256 length, uint256 at, uint256 raw) public {
        // Every byte value but the 26 letters: 0x00-0x40, then 0x5B-0xFF.
        uint256 c = bound(raw, 0, 255 - 26);
        if (c >= 0x41) c += 26;
        length = bound(length, 1, 25);
        at = bound(at, 0, length);
        bytes memory b = new bytes(length + 1);
        for (uint256 i; i <= length; ++i) {
            b[i] = i == at ? bytes1(uint8(c)) : bytes1("Q");
        }
        vm.expectRevert(RuneNames.InvalidName.selector);
        h.letters(string(b));
    }

    function test_ValidSymbols() public view {
        h.checkSymbol("A");
        h.checkSymbol("OKP");
        h.checkSymbol("ABCDEF");
        h.checkSymbol("$");
        h.checkSymbol("\xe2\x80\xa2");
        h.checkSymbol("\xc2\xa2");
        h.checkSymbol("\xf0\x9f\x8c\x8a");
        h.checkSymbol("\xf0\x9f\x8c\x8a\xf0\x9f\x8c\x8a\xf0\x9f\x8c\x8aABC");
        h.checkSymbol("\xef\xbf\xbd");
        h.checkSymbol("\xf4\x8f\xbf\xbf");
    }

    function test_InvalidSymbols() public {
        string[14] memory bad = [
            "",
            "ABCDEFG",
            "\x01",
            "A\x7f",
            "\x80",
            "\xe2\x80",
            "\xc0\x80",
            "\xc1\xbf",
            "\xe0\x80\x80",
            "\xed\xa0\x80",
            "\xf0\x80\x80\x80",
            "\xf4\x90\x80\x80",
            "\xf5\x80\x80\x80",
            "\xc2\x80"
        ];
        for (uint256 i; i < bad.length; ++i) {
            vm.expectRevert(RuneNames.InvalidSymbol.selector);
            h.checkSymbol(bad[i]);
        }
    }
}

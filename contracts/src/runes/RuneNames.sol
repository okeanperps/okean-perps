// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

/// @title RuneNames
/// @notice Rune name and symbol rules. A name is 1 to 26 letters A-Z, with single spacers "•"
///         (U+2022, UTF-8 E2 80 A2) allowed between two letters, as in OKEAN•PERPS. Two names
///         are the same rune when their letters match, spacers ignored. A symbol is 1 to 6
///         characters of well-formed UTF-8 with no control characters.
library RuneNames {
    uint256 internal constant MAX_LETTERS = 26;
    uint256 internal constant MAX_SYMBOL_CHARS = 6;

    error InvalidName();
    error InvalidSymbol();

    /// @notice The name's letters, spacers removed. Reverts with InvalidName unless `name`
    ///         follows the rules.
    function letters(string memory name) internal pure returns (bytes memory out) {
        bytes memory b = bytes(name);
        out = new bytes(b.length);
        uint256 n;
        uint256 i;
        while (i < b.length) {
            bytes1 c = b[i];
            if (c >= 0x41 && c <= 0x5A) {
                if (n == MAX_LETTERS) revert InvalidName();
                out[n++] = c;
                ++i;
                continue;
            }
            // A spacer: after a letter, and followed by one.
            if (
                c != 0xE2 || i + 3 >= b.length || b[i + 1] != 0x80 || b[i + 2] != 0xA2 || i == 0
                    || !_isLetter(b[i - 1]) || !_isLetter(b[i + 3])
            ) revert InvalidName();
            i += 3;
        }
        if (n == 0) revert InvalidName();
        assembly ("memory-safe") {
            mstore(out, n)
        }
    }

    /// @notice The key two names share when they are the same rune.
    function key(string memory name) internal pure returns (bytes32) {
        return keccak256(letters(name));
    }

    /// @notice Reverts with InvalidSymbol unless `symbol` is 1 to 6 characters of well-formed
    ///         UTF-8 with no control characters.
    function checkSymbol(string memory symbol) internal pure {
        bytes memory b = bytes(symbol);
        uint256 chars = 0;
        uint256 i;
        while (i < b.length) {
            uint8 c = uint8(b[i]);
            uint256 len = 0;
            uint8 lo = 0x80;
            uint8 hi = 0xBF;
            if (c < 0x80) {
                if (c < 0x20 || c == 0x7F) revert InvalidSymbol();
                len = 1;
            } else if (c >= 0xC2 && c <= 0xDF) {
                len = 2;
            } else if (c >= 0xE0 && c <= 0xEF) {
                len = 3;
                // No overlong forms and no surrogates.
                if (c == 0xE0) lo = 0xA0;
                if (c == 0xED) hi = 0x9F;
            } else if (c >= 0xF0 && c <= 0xF4) {
                len = 4;
                if (c == 0xF0) lo = 0x90;
                if (c == 0xF4) hi = 0x8F;
            } else {
                revert InvalidSymbol();
            }
            if (i + len > b.length) revert InvalidSymbol();
            for (uint256 j = 1; j < len; ++j) {
                uint8 d = uint8(b[i + j]);
                // The first continuation byte has the lead byte's own range.
                if (j == 1 ? (d < lo || d > hi) : (d < 0x80 || d > 0xBF)) revert InvalidSymbol();
            }
            // C1 controls, U+0080 to U+009F: C2 80 to C2 9F.
            if (c == 0xC2 && uint8(b[i + 1]) < 0xA0) revert InvalidSymbol();
            i += len;
            ++chars;
        }
        if (chars == 0 || chars > MAX_SYMBOL_CHARS) revert InvalidSymbol();
    }

    function _isLetter(bytes1 c) private pure returns (bool) {
        return c >= 0x41 && c <= 0x5A;
    }
}

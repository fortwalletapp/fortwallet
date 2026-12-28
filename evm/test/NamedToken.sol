// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {MockToken} from "./MockToken.sol";

/// @dev A test token with a symbol and decimals, like real ones.
contract NamedToken is MockToken {
    string public symbol = "GOLD";
    uint8 public decimals = 8;
    uint256 public totalSupply = 1e15;
}

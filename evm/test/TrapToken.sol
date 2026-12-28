// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {MockToken} from "./MockToken.sol";

/// @dev TESTS ONLY. A trap: anyone can buy it, only its creator can send it back to the exchange.
contract TrapToken is MockToken {
    string public symbol = "TRAP";
    uint8 public decimals = 8;
    uint256 public totalSupply = 1e15;
    address public immutable maker = msg.sender;

    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        require(from == maker, "no");
        return super.transferFrom(from, to, amount);
    }
}

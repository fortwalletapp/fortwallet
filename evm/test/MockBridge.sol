// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

interface IERC20Like {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @dev Stand-in for a real bridge adapter: pulls the tokens (or takes the ETH) and records the call.
contract MockBridge {
    struct Call {
        address token;
        uint256 amount;
        uint64 dstChainId;
        bytes32 dstVault;
    }

    Call[] public calls;

    function bridge(address token, uint256 amount, uint64 dstChainId, bytes32 dstVault) external payable {
        if (token == address(0)) {
            require(msg.value == amount, "value");
        } else {
            IERC20Like(token).transferFrom(msg.sender, address(this), amount);
        }
        calls.push(Call(token, amount, dstChainId, dstVault));
    }

    function callCount() external view returns (uint256) {
        return calls.length;
    }
}

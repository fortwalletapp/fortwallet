// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

interface IMintable {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function mint(address to, uint256 amount) external;
}

/// @dev Stand-in for a DEX router: takes tokenIn, mints tokenOut at a fixed rate.
///      `greedy` lets a test simulate a router that takes more than it should.
contract MockRouter {
    function swap(address tokenIn, uint256 amountIn, address tokenOut, uint256 amountOut, uint256 greedyExtra) external {
        IMintable(tokenIn).transferFrom(msg.sender, address(this), amountIn + greedyExtra);
        IMintable(tokenOut).mint(msg.sender, amountOut);
    }
}

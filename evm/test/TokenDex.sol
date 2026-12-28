// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
// TESTS ONLY. An exchange with a token/token pool and none for the network's coin (as on Anubis Chain), 1 A = 100 B.
interface ITD { function transfer(address, uint256) external returns (bool); function transferFrom(address, address, uint256) external returns (bool); }
contract TokenDex {
    address public immutable WETH = address(0xC01A); address public immutable factory = address(0xFAC7); address public immutable a; address public immutable b;
    constructor(address x, address y) { a = x; b = y; }
    function rate(uint256 n, address x, address y) internal view returns (uint256) { if (x == a && y == b) return n * 100; if (x == b && y == a) return n / 100; revert("no pair"); }
    function getAmountsOut(uint256 n, address[] calldata p) external view returns (uint256[] memory r) { r = new uint256[](p.length); r[0] = n; for (uint256 i = 1; i < p.length; ++i) r[i] = rate(r[i - 1], p[i - 1], p[i]); }
    function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256 n, uint256 min, address[] calldata p, address to, uint256 dl) external {
        require(block.timestamp <= dl && p.length == 2, "bad"); uint256 o = rate(n, p[0], p[1]); require(o >= min, "min"); ITD(p[0]).transferFrom(msg.sender, address(this), n); ITD(p[1]).transfer(to, o);
    }
    function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256, address[] calldata, address, uint256) external payable { revert("no pair"); }
    function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256, uint256, address[] calldata, address, uint256) external pure { revert("no pair"); }
}

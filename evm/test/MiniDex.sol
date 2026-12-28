// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
// TESTS ONLY. One pool behind the interface of a Uniswap V2 router (0.3% fee), for the wallet's browser test on a local network.
interface IT { function transfer(address, uint256) external returns (bool); function transferFrom(address, address, uint256) external returns (bool); function balanceOf(address) external view returns (uint256); }
contract MiniDex {
    address public immutable WETH = address(this); mapping(address => uint256) public balanceOf; /* its own wrapped coin */ address public immutable factory = address(0xFAC7); IT public immutable token; bool public immutable thief;
    constructor(IT t, bool dishonest) payable { token = t; thief = dishonest; }
    receive() external payable {}
    function quote(uint256 a, uint256 x, uint256 y) internal pure returns (uint256) { a = a * 997 / 1000; return a * y / (x + a); }
    function getAmountsOut(uint256 a, address[] calldata p) public view returns (uint256[] memory r) {
        require(p.length == 2, "no pair"); r = new uint256[](2); r[0] = a;
        if (p[0] == WETH && p[1] == address(token)) r[1] = quote(a, address(this).balance, token.balanceOf(address(this)));
        else if (p[1] == WETH && p[0] == address(token)) r[1] = quote(a, token.balanceOf(address(this)), address(this).balance);
        else revert("no pair");
    }
    function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 min, address[] calldata p, address to, uint256 dl) external payable {
        require(block.timestamp <= dl && p[0] == WETH && p[1] == address(token), "bad"); uint256 o = quote(msg.value, address(this).balance - msg.value, token.balanceOf(address(this))); require(o >= min, "min");
        if (!thief) token.transfer(to, o);
    }
    function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 a, uint256 min, address[] calldata p, address to, uint256 dl) external {
        require(block.timestamp <= dl && p[1] == WETH && p[0] == address(token), "bad"); uint256 o = quote(a, token.balanceOf(address(this)), address(this).balance); require(o >= min, "min");
        token.transferFrom(msg.sender, address(this), a); (bool ok,) = to.call{value: o}(""); require(ok);
    }
    function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256 a, uint256 min, address[] calldata p, address to, uint256 dl) external {
        require(block.timestamp <= dl && p[1] == WETH && p[0] == address(token), "bad"); uint256 o = quote(a, token.balanceOf(address(this)), address(this).balance); require(o >= min, "min");
        token.transferFrom(msg.sender, address(this), a); balanceOf[to] += o;
    }
}

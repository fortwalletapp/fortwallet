// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortXPay} from "../src/FortXPay.sol";
import {MockToken} from "./MockToken.sol";

/// Shared set-up and helpers for the tests of payments by post.
abstract contract XPayBase is Test {
    FortXPay pay;
    MockToken usdc;
    uint256 constant ATT = 0xA77E57E4;
    address owner = makeAddr("owner");
    address guard = makeAddr("guard");
    address bob = makeAddr("bob"); // sends
    address alice = makeAddr("alice"); // receives
    address thief = makeAddr("thief");
    address relayer = makeAddr("relayer"); // Fort Wallet's server, pays the network fees, has no right in the contract
    uint64 constant BOB_X = 1111;
    uint64 constant ALICE_X = 2222;
    address constant COIN = address(0);
    uint64 post = 9_000_000_000_000_000_001;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        vm.chainId(8453);
        pay = new FortXPay(owner, vm.addr(ATT), guard);
        usdc = new MockToken();
        _caps(address(usdc), 100_000, 200e6, 50e6, 500e6);
        _caps(COIN, 0.0001 ether, 0.1 ether, 0.02 ether, 0.3 ether);
        usdc.mint(bob, 10_000e6);
        vm.deal(bob, 100 ether);
        vm.prank(bob);
        usdc.approve(address(pay), type(uint256).max);
    }

    function _caps(address token, uint128 least, uint128 each, uint128 instant, uint128 daily) internal {
        address[] memory t = new address[](1);
        t[0] = token;
        FortXPay.Cap[] memory c = new FortXPay.Cap[](1);
        c[0] = FortXPay.Cap({on: true, least: least, each: each, instant: instant, daily: daily});
        vm.prank(owner);
        pay.setCaps(t, c);
    }

    function _domain(uint256 chain, address at_) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("FortXPay"),
                keccak256("1"),
                chain,
                at_
            )
        );
    }

    function _sign(uint256 key, bytes32 domain, bytes32 what) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, keccak256(abi.encodePacked("\x19\x01", domain, what)));
        return abi.encodePacked(r, s, v);
    }

    function _claimHash(uint64 xId, address to, uint256 deadline) internal pure returns (bytes32) {
        return keccak256(abi.encode(keccak256("Claim(uint64 xId,address to,uint256 deadline)"), xId, to, deadline));
    }

    function _claimSig(uint64 xId, address to, uint256 deadline) internal view returns (bytes memory) {
        return _sign(ATT, _domain(block.chainid, address(pay)), _claimHash(xId, to, deadline));
    }

    function _one(uint256 id) internal pure returns (uint256[] memory l) {
        l = new uint256[](1);
        l[0] = id;
    }

    function _claim(uint256 id, uint64 xId, address to) internal {
        uint256 d = block.timestamp + 20 minutes;
        bytes memory s = _claimSig(xId, to, d);
        vm.prank(relayer);
        pay.claim(_one(id), xId, to, d, s);
    }

    function _deposit(address token, uint256 amount) internal returns (uint256) {
        vm.prank(bob);
        return token == COIN ? pay.deposit{value: amount}(ALICE_X, token, amount, post) : pay.deposit(ALICE_X, token, amount, post);
    }

    function _order(address token, address to, uint256 amount) internal returns (FortXPay.Order memory o) {
        o = FortXPay.Order({
            from: bob, fromX: BOB_X, to: to, toX: ALICE_X, token: token, amount: amount, post: ++post, deadline: block.timestamp + 20 minutes
        });
    }

    function _orderHash(FortXPay.Order memory o) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("Pay(address from,uint64 fromX,address to,uint64 toX,address token,uint256 amount,uint64 post,uint256 deadline)"),
                o.from, o.fromX, o.to, o.toX, o.token, o.amount, o.post, o.deadline
            )
        );
    }

    function _orderSig(FortXPay.Order memory o) internal view returns (bytes memory) {
        return _sign(ATT, _domain(block.chainid, address(pay)), _orderHash(o));
    }

    function _pay(address token, address to, uint256 amount) internal returns (uint256 id) {
        FortXPay.Order memory o = _order(token, to, amount);
        bytes memory s = _orderSig(o);
        vm.prank(relayer);
        id = pay.pay(o, s);
    }

    function _auto(address token, uint128 each, uint128 daily, uint256 pocket) internal {
        vm.prank(bob);
        pay.setAuto{value: pocket}(token, BOB_X, each, daily, uint64(block.timestamp + 30 days));
    }

    function _stop(address who, address token) internal {
        address[] memory t = new address[](1);
        t[0] = token;
        vm.prank(who);
        pay.stopAuto(t);
    }
}

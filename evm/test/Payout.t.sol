// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortPayout} from "../src/FortPayout.sol";
import {MockToken} from "./MockToken.sol";

contract Nasty {
    FortPayout pay_;
    bool again;

    constructor(FortPayout p) {
        pay_ = p;
    }

    function transferFrom(address, address, uint256) external returns (bool) {
        if (!again) {
            again = true;
            address[] memory to = new address[](1);
            uint256[] memory a = new uint256[](1);
            (to[0], a[0]) = (address(7), 1);
            pay_.pay("x", address(this), to, a); // as itself: another payer, another list
        }
        return true;
    }
}

contract Refuses {
    function transferFrom(address, address to, uint256) external pure returns (bool) {
        return to != address(2);
    }
}

contract PayoutTest is Test {
    FortPayout p;
    MockToken t;
    address boss = address(0xB055);

    function setUp() public {
        p = new FortPayout();
        t = new MockToken();
        t.mint(boss, 1000);
        vm.prank(boss);
        t.approve(address(p), 600);
    }

    function list(uint256 n, uint256 each) internal pure returns (address[] memory to, uint256[] memory a) {
        to = new address[](n);
        a = new uint256[](n);
        for (uint256 i; i < n; i++) (to[i], a[i]) = (address(uint160(100 + i)), each);
    }

    function test_paysOnce() public {
        (address[] memory to, uint256[] memory a) = list(3, 100);
        vm.startPrank(boss);
        assertEq(p.pay("w1", address(t), to, a), 300);
        assertEq(t.balanceOf(address(102)), 100);
        assertEq(p.paid(boss, "w1"), 300);
        vm.expectRevert(FortPayout.AlreadyPaid.selector);
        p.pay("w1", address(t), to, a);
        p.pay("w2", address(t), to, a);
        assertEq(t.balanceOf(boss), 400);
        assertEq(t.balanceOf(address(p)), 0);
    }

    function test_allOrNobody() public {
        (address[] memory to, uint256[] memory a) = list(7, 100); // 700, and 600 are allowed
        vm.prank(boss);
        vm.expectRevert(abi.encodeWithSelector(FortPayout.NotPaid.selector, address(106)));
        p.pay("w1", address(t), to, a);
        assertEq(t.balanceOf(boss), 1000);
        assertEq(p.paid(boss, "w1"), 0);
        Refuses r = new Refuses();
        to[1] = address(2);
        vm.expectRevert(abi.encodeWithSelector(FortPayout.NotPaid.selector, address(2)));
        p.pay("w1", address(r), to, a);
    }

    function test_nobodyElseUsesTheApproval() public {
        (address[] memory to, uint256[] memory a) = list(1, 100);
        vm.prank(address(0xBAD));
        vm.expectRevert();
        p.pay("w1", address(t), to, a);
        vm.prank(boss);
        p.pay("w1", address(t), to, a); // and a stranger cannot use up a number of ours
    }

    function test_badLists() public {
        (address[] memory to, uint256[] memory a) = list(201, 1);
        vm.startPrank(boss);
        vm.expectRevert(FortPayout.BadList.selector);
        p.pay("w", address(t), to, a);
        (to, a) = list(0, 1);
        vm.expectRevert(FortPayout.BadList.selector);
        p.pay("w", address(t), to, a);
        (to, a) = list(2, 0);
        vm.expectRevert(FortPayout.BadList.selector);
        p.pay("w", address(t), to, a);
        (to,) = list(2, 1);
        (, a) = list(3, 1);
        vm.expectRevert(FortPayout.BadList.selector);
        p.pay("w", address(t), to, a);
        (to, a) = list(2, 1);
        vm.expectRevert(FortPayout.BadList.selector);
        p.pay("w", address(0x1234), to, a); // no token there
    }

    function test_reentry() public {
        Nasty n = new Nasty(p);
        (address[] memory to, uint256[] memory a) = list(2, 5);
        vm.prank(boss);
        p.pay("x", address(n), to, a);
        assertEq(p.paid(boss, "x"), 10);
        assertEq(p.paid(address(n), "x"), 1);
    }

    function testFuzz_sums(uint8 n, uint64 each) public {
        n = uint8(bound(n, 1, 200));
        each = uint64(bound(each, 1, type(uint64).max));
        (address[] memory to, uint256[] memory a) = list(n, each);
        t.mint(boss, uint256(n) * each);
        vm.startPrank(boss);
        t.approve(address(p), uint256(n) * each);
        assertEq(p.pay("f", address(t), to, a), uint256(n) * each);
        assertEq(t.allowance(boss, address(p)), 0);
    }
}

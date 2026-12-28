// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortWalletVault} from "../src/FortWalletVault.sol";
import {MockToken} from "./MockToken.sol";
import {Lim} from "./Lim.sol";

/// The three ways a user can protect a vault, with the contract as it is (no contract change):
///   1. limit only  : under the cap, instant; above it, held for the shortest wait (1 hour, cancellable)
///   2. delay only  : every send waits the chosen time (cap = 0)
///   3. both        : under the cap, instant; above it, held for the chosen time
contract ModesTest is Test {
    MockToken usdc;
    address owner = makeAddr("owner");
    address g1 = makeAddr("g1");
    address maya = makeAddr("maya");
    address emergency = makeAddr("emergency");
    uint256 constant USDC = 1e6;

    function _vault(uint256 daily, uint256 holdAbove, uint64 delay) internal returns (FortWalletVault v) {
        usdc = new MockToken();
        address[] memory gs = new address[](1);
        gs[0] = g1;
        v = new FortWalletVault(owner, gs, 1, Lim.one(address(usdc)), Lim.one(daily), Lim.one(holdAbove), delay, emergency, address(0));
        usdc.mint(address(v), 5000 * USDC);
        vm.prank(owner);
        v.proposeTrusted(maya);
        skip(delay);
        v.confirmTrusted(maya);
    }

    function _send(FortWalletVault v, uint256 amount) internal returns (uint256 id, bool instant) {
        vm.prank(owner);
        return v.send(address(usdc), maya, amount);
    }

    function test_LimitOnly() public {
        FortWalletVault v = _vault(500 * USDC, 500 * USDC, v_min());
        (, bool a) = _send(v, 500 * USDC);
        assertTrue(a, "at the cap: instant");
        (uint256 id, bool b) = _send(v, 1 * USDC);
        assertFalse(b, "over the cap: held");
        skip(1 hours);
        v.execute(id);
        assertEq(usdc.balanceOf(maya), 501 * USDC);
    }

    function test_DelayOnly() public {
        FortWalletVault v = _vault(0, 0, 3 days);
        (uint256 id, bool a) = _send(v, 1 * USDC);
        assertFalse(a, "even 1 USDC waits");
        skip(3 days - 1);
        vm.expectRevert();
        v.execute(id);
        skip(1);
        v.execute(id);
        assertEq(usdc.balanceOf(maya), 1 * USDC);
    }

    function test_Both() public {
        FortWalletVault v = _vault(1000 * USDC, 200 * USDC, 2 days);
        (, bool a) = _send(v, 200 * USDC);
        assertTrue(a);
        (uint256 id, bool b) = _send(v, 201 * USDC);
        assertFalse(b);
        skip(1 days);
        vm.expectRevert();
        v.execute(id);
        skip(1 days);
        v.execute(id);
        assertEq(usdc.balanceOf(maya), 401 * USDC);
    }

    function v_min() internal pure returns (uint64) { return 1 hours; }
}

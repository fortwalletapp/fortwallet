// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortWalletVault} from "../src/FortWalletVault.sol";
import {MockToken} from "./MockToken.sol";
import {Lim} from "./Lim.sol";

/// Default: within the limits, a send leaves at once to ANY address (no 24 h wait for each new recipient).
/// The limits cap what a stolen key can take at once. The stricter option keeps "trusted addresses only".
contract NewRecipientsTest is Test {
    FortWalletVault vault;
    MockToken usdc;
    address owner = makeAddr("owner");
    address g1 = makeAddr("g1");
    address g2 = makeAddr("g2");
    address emergency = makeAddr("emergency");
    address shop = makeAddr("shop");
    address thief = makeAddr("thief");
    uint256 constant USDC = 1e6;

    function setUp() public {
        usdc = new MockToken();
        vault = new FortWalletVault(owner, Lim.two(g1, g2), 1, Lim.one(address(usdc)), Lim.one(1000 * USDC), Lim.one(500 * USDC), 24 hours, emergency, address(0));
        usdc.mint(address(vault), 10_000 * USDC);
    }

    function test_NewAddressWithinLimitsIsInstant() public {
        assertFalse(vault.trustedOnly());
        vm.prank(owner);
        (, bool instant) = vault.send(address(usdc), shop, 200 * USDC);
        assertTrue(instant);
        assertEq(usdc.balanceOf(shop), 200 * USDC);
    }

    function test_AboveLimitsStillWaits() public {
        vm.prank(owner);
        (, bool a) = vault.send(address(usdc), shop, 600 * USDC); // above 500 per send
        assertFalse(a);
        vm.startPrank(owner);
        vault.send(address(usdc), shop, 500 * USDC);
        (, bool b) = vault.send(address(usdc), shop, 500 * USDC);
        (, bool c) = vault.send(address(usdc), shop, 1 * USDC); // over 1,000 in 24 h
        vm.stopPrank();
        assertTrue(b);
        assertFalse(c);
    }

    /// The price of convenience: a stolen key takes at most the daily limit at once; the rest waits and can be cancelled.
    function test_StolenKeyBoundedByLimits() public {
        vm.startPrank(owner);
        for (uint256 i; i < 5; i++) vault.send(address(usdc), thief, 500 * USDC);
        vm.stopPrank();
        assertEq(usdc.balanceOf(thief), 1000 * USDC, "only the daily limit left at once");
        assertEq(usdc.balanceOf(address(vault)), 9000 * USDC);
    }

    function test_StricterOptionAtOnceByOwnerOrGuardian() public {
        vm.prank(g1); // e.g. a guardian who learns the phone was stolen
        vault.requireTrustedForInstant();
        vm.prank(owner);
        (, bool instant) = vault.send(address(usdc), thief, 1 * USDC);
        assertFalse(instant);
    }

    function test_TurningStrictOffWaitsOrGuardian() public {
        vm.startPrank(owner);
        vault.requireTrustedForInstant();
        vault.proposeAnyAddressInstant();
        vm.stopPrank();
        assertTrue(vault.trustedOnly());
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.applyAnyAddressInstant();
        skip(3 days);
        vault.applyAnyAddressInstant();
        assertFalse(vault.trustedOnly());

        vm.startPrank(owner);
        vault.requireTrustedForInstant();
        vault.proposeAnyAddressInstant();
        vm.stopPrank();
        vm.prank(owner);
        vm.expectRevert(FortWalletVault.NotGuardian.selector);
        vault.approveAnyAddressInstant();
        vm.prank(g2);
        vault.approveAnyAddressInstant();
        assertFalse(vault.trustedOnly());
    }

    function test_GuardianCancelsTurningStrictOff() public {
        vm.startPrank(owner);
        vault.requireTrustedForInstant();
        vault.proposeAnyAddressInstant();
        vm.stopPrank();
        vm.prank(g1);
        vault.requireTrustedForInstant(); // cancels the waiting request
        skip(3 days);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.applyAnyAddressInstant();
        assertTrue(vault.trustedOnly());
    }
}

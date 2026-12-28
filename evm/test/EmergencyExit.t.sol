// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortWalletVault} from "../src/FortWalletVault.sol";
import {MockToken} from "./MockToken.sol";
import {Lim} from "./Lim.sol";

/// The emergency key is created offline by the user. Fort Wallet only ever knows its address.
contract EmergencyExitTest is Test {
    FortWalletVault vault;
    MockToken usdc;
    MockToken weth;

    address owner = makeAddr("owner");
    address g1 = makeAddr("guardian1");
    address g2 = makeAddr("guardian2");
    address g3 = makeAddr("guardian3");
    address emergency = makeAddr("emergencyKeyOnPaper");
    address safePlace = makeAddr("userHardwareWallet");
    address thief = makeAddr("thief");

    uint256 constant USDC = 1e6;

    function setUp() public {
        usdc = new MockToken();
        weth = new MockToken();
        address[] memory gs = new address[](3);
        (gs[0], gs[1], gs[2]) = (g1, g2, g3);
        vault = new FortWalletVault(owner, gs, 2, Lim.two(address(usdc), address(0)), Lim.two(1000 * USDC, 1000 * USDC), Lim.two(500 * USDC, 500 * USDC), 24 hours, emergency, address(0));
        usdc.mint(address(vault), 2450 * USDC);
        weth.mint(address(vault), 3 ether);
        vm.deal(address(vault), 1 ether);
    }

    function _tokens() internal view returns (address[] memory t) {
        t = new address[](2);
        (t[0], t[1]) = (address(usdc), address(weth));
    }

    /// The app and Fort Wallet's servers are gone. Nobody else does anything.
    function test_ExitWorksWithAppCompletelyOff() public {
        vm.prank(emergency);
        vault.startEmergencyExit(safePlace);
        skip(7 days);
        vm.prank(safePlace); // the exit address (or the emergency key) finishes it, e.g. from a block explorer
        vault.completeEmergencyExit(_tokens());
        assertEq(usdc.balanceOf(safePlace), 2450 * USDC);
        assertEq(weth.balanceOf(safePlace), 3 ether);
        assertEq(safePlace.balance, 1 ether);
        assertEq(usdc.balanceOf(address(vault)), 0);
    }

    function test_ExitWorksEvenWhenFrozen() public {
        vm.prank(g1);
        vault.freeze(); // e.g. a compromised app froze everything
        vm.prank(emergency);
        vault.startEmergencyExit(safePlace);
        skip(7 days);
        vm.prank(emergency);
        vault.completeEmergencyExit(_tokens());
        assertEq(usdc.balanceOf(safePlace), 2450 * USDC);
    }

    function test_ExitWaitsSevenDays() public {
        vm.prank(emergency);
        vault.startEmergencyExit(safePlace);
        skip(7 days - 1);
        vm.prank(emergency);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.completeEmergencyExit(_tokens());
    }

    function test_OnlyEmergencyKeyCanStart() public {
        vm.prank(owner);
        vm.expectRevert(FortWalletVault.NotEmergencyKey.selector);
        vault.startEmergencyExit(owner);
        vm.prank(thief);
        vm.expectRevert(FortWalletVault.NotEmergencyKey.selector);
        vault.startEmergencyExit(thief);
    }

    /// Someone found the paper key. The owner (or a guardian) sees the alert and stops it.
    function test_StolenEmergencyKeyIsStopped() public {
        vm.prank(emergency);
        vault.startEmergencyExit(thief);
        vm.prank(g3);
        vault.cancelEmergencyExit(); // request
        skip(24 hours);
        vm.prank(g3);
        vault.cancelEmergencyExit(); // takes effect
        skip(7 days);
        vm.expectRevert(FortWalletVault.NoExit.selector);
        vault.completeEmergencyExit(_tokens());
        assertEq(usdc.balanceOf(thief), 0);
    }

    function test_StrangerCannotCancelExit() public {
        vm.prank(emergency);
        vault.startEmergencyExit(safePlace);
        vm.prank(thief);
        vm.expectRevert(FortWalletVault.NotOwnerOrGuardian.selector);
        vault.cancelEmergencyExit();
    }

    /// A thief with the phone cannot quietly swap the emergency key for their own.
    function test_EmergencyKeyRotationWaitsAndCanBeStopped() public {
        vm.prank(owner);
        vault.proposeEmergencyKey(thief);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.confirmEmergencyKey();
        vm.prank(g2);
        vault.cancelEmergencyKeyChange();
        skip(7 days);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.confirmEmergencyKey();
        assertEq(vault.emergencyKey(), emergency);
    }

    function test_EmergencyKeyRotationAfterDelay() public {
        address newPaper = makeAddr("newPaperKey");
        vm.prank(owner);
        vault.proposeEmergencyKey(newPaper);
        skip(7 days);
        vault.confirmEmergencyKey();
        assertEq(vault.emergencyKey(), newPaper);
        vm.prank(emergency); // the old key no longer works
        vm.expectRevert(FortWalletVault.NotEmergencyKey.selector);
        vault.startEmergencyExit(emergency);
    }

    function test_EmergencyKeyMustDifferFromOwner() public {
        address[] memory gs = new address[](3);
        (gs[0], gs[1], gs[2]) = (g1, g2, g3);
        vm.expectRevert(FortWalletVault.BadConfig.selector);
        new FortWalletVault(owner, gs, 2, Lim.one(address(usdc)), Lim.one(uint256(1)), Lim.one(uint256(1)), 24 hours, owner, address(0));
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortWalletVault} from "../src/FortWalletVault.sol";
import {MockToken} from "./MockToken.sol";
import {Lim} from "./Lim.sol";

/// A vault with no guardian (the user's choice, with a warning in the app). Guardians can be added later.
contract NoGuardiansTest is Test {
    FortWalletVault vault;
    MockToken usdc;
    address owner = makeAddr("owner");
    address emergency = makeAddr("emergency");
    address thief = makeAddr("thief");
    address friend = makeAddr("friend");
    address safePlace = makeAddr("safePlace");
    uint256 constant USDC = 1e6;

    function setUp() public {
        usdc = new MockToken();
        vault = new FortWalletVault(owner, new address[](0), 0, Lim.one(address(usdc)), Lim.one(1000 * USDC), Lim.one(500 * USDC), 24 hours, emergency, address(0));
        usdc.mint(address(vault), 5000 * USDC);
    }

    function test_CreatedWithoutGuardians() public view {
        assertEq(vault.guardianList().length, 0);
        assertEq(vault.threshold(), 0);
    }

    function test_ThresholdMustMatch() public {
        vm.expectRevert(FortWalletVault.BadConfig.selector);
        new FortWalletVault(owner, new address[](0), 1, Lim.one(address(usdc)), Lim.one(1), Lim.one(1), 24 hours, emergency, address(0));
        vm.expectRevert(FortWalletVault.BadConfig.selector);
        new FortWalletVault(owner, Lim.two(friend, thief), 0, Lim.one(address(usdc)), Lim.one(1), Lim.one(1), 24 hours, emergency, address(0));
    }

    /// With no guardian, an exit must not count as "backed": the owner can still stop a stolen emergency key.
    function test_OwnerCanStillCancelAnExit() public {
        vm.prank(emergency);
        vault.startEmergencyExit(thief);
        vm.prank(owner);
        vault.cancelEmergencyExit();
        assertEq(vault.exitEta(), 0);
    }

    function test_ExitStillWorks() public {
        vm.prank(emergency);
        vault.startEmergencyExit(safePlace);
        skip(7 days);
        vm.prank(emergency);
        vault.completeEmergencyExit(Lim.one(address(usdc)));
        assertEq(usdc.balanceOf(safePlace), 5000 * USDC);
    }

    function test_NobodyCanApproveOrRecover() public {
        vm.prank(owner);
        (uint256 id,) = vault.send(address(usdc), friend, 3000 * USDC);
        vm.prank(friend);
        vm.expectRevert(FortWalletVault.NotGuardian.selector);
        vault.approveTransfer(id);
        vm.prank(friend);
        vm.expectRevert(FortWalletVault.NotGuardian.selector);
        vault.voteRecovery(friend);
    }

    /// The owner's rule for a vault with no guardian: within the instant limits it leaves at once; above them it
    /// waits the full delay, and nobody can shorten that wait.
    function test_InstantWithinLimitsAboveWaitsFullDelay() public {
        vm.startPrank(owner);
        (, bool small) = vault.send(address(usdc), friend, 500 * USDC);
        (uint256 id, bool big) = vault.send(address(usdc), friend, 2000 * USDC);
        vm.stopPrank();
        assertTrue(small, "within the instant limit: at once");
        assertFalse(big, "above: waits");
        skip(24 hours - 1);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.execute(id);
        skip(1);
        vault.execute(id);
        assertEq(usdc.balanceOf(friend), 2500 * USDC);
    }

    function test_AddAGuardianLater() public {
        vm.prank(owner);
        vault.proposeGuardianChange(address(0), friend, 1);
        skip(48 hours);
        vault.confirmGuardianChange();
        assertTrue(vault.isGuardian(friend));
        assertEq(vault.threshold(), 1);
    }

    function test_RemoveTheLastGuardian() public {
        vm.prank(owner);
        vault.proposeGuardianChange(address(0), friend, 1);
        skip(48 hours);
        vault.confirmGuardianChange();
        vm.prank(owner);
        vault.proposeGuardianChange(friend, address(0), 0);
        skip(48 hours);
        vault.confirmGuardianChange();
        assertEq(vault.guardianList().length, 0);
        assertEq(vault.threshold(), 0);
    }
}

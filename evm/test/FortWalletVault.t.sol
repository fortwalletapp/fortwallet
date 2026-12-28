// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortWalletVault} from "../src/FortWalletVault.sol";
import {MockToken} from "./MockToken.sol";
import {Lim} from "./Lim.sol";

contract FortWalletVaultTest is Test {
    FortWalletVault vault;
    MockToken usdc;

    address owner = makeAddr("owner");
    address g1 = makeAddr("guardian1");
    address g2 = makeAddr("guardian2");
    address g3 = makeAddr("guardian3");
    address maya = makeAddr("maya");
    address thief = makeAddr("thief");
    address emergency = makeAddr("emergencyKeyOnPaper");
    address newPhone = makeAddr("newPhone");

    uint256 constant USDC = 1e6;
    uint64 constant DELAY = 24 hours;

    function setUp() public {
        usdc = new MockToken();
        address[] memory gs = new address[](3);
        (gs[0], gs[1], gs[2]) = (g1, g2, g3);
        vault = new FortWalletVault(owner, gs, 2, Lim.two(address(usdc), address(0)), Lim.two(1000 * USDC, 1000 * USDC), Lim.two(500 * USDC, 500 * USDC), DELAY, emergency, address(0));
        usdc.mint(address(vault), 2450 * USDC);
        vm.deal(address(vault), 1 ether);
        vm.prank(owner);
        vault.requireTrustedForInstant(); // these tests check the stricter option
    }

    function _trust(address who) internal {
        vm.prank(owner);
        vault.proposeTrusted(who);
        skip(DELAY);
        vault.confirmTrusted(who);
    }

    function _held(uint256 id) internal view returns (bool) {
        (,,,, bool done,) = vault.transfers(id);
        return !done;
    }

    // ------------------------------------------------------------ sending

    function test_TrustedWithinLimitIsInstant() public {
        _trust(maya);
        vm.prank(owner);
        (, bool instant) = vault.send(address(usdc), maya, 300 * USDC);
        assertTrue(instant);
        assertEq(usdc.balanceOf(maya), 300 * USDC);
        assertEq(vault.spentToday(address(usdc)), 300 * USDC);
    }

    function test_OverDailyLimitIsHeldEvenForTrusted() public {
        _trust(maya);
        vm.startPrank(owner);
        vault.send(address(usdc), maya, 400 * USDC);
        vault.send(address(usdc), maya, 400 * USDC);
        (uint256 id, bool instant) = vault.send(address(usdc), maya, 300 * USDC); // 1,100 > 1,000
        vm.stopPrank();
        assertFalse(instant);
        assertTrue(_held(id));
        assertEq(usdc.balanceOf(maya), 800 * USDC);
    }

    function test_AboveUserThresholdIsHeldEvenForTrusted() public {
        _trust(maya);
        vm.prank(owner);
        (uint256 id, bool instant) = vault.send(address(usdc), maya, 600 * USDC); // > 500 threshold
        assertFalse(instant);
        assertTrue(_held(id));
        assertEq(usdc.balanceOf(maya), 0);
    }

    function test_UserPicksOwnThresholdAndWait() public {
        _trust(maya);
        vm.prank(owner);
        vault.proposeLimits(address(usdc), 1000 * USDC, 100 * USDC); // stricter: applies now
        vm.prank(owner);
        vault.proposeDelay(7 days); // longer: applies now
        (uint256 limit, uint256 holdAbove) = vault.limits(address(usdc));
        assertEq(limit, 1000 * USDC);
        assertEq(holdAbove, 100 * USDC);
        assertEq(vault.delay(), 7 days);

        vm.prank(owner);
        (uint256 id, bool instant) = vault.send(address(usdc), maya, 150 * USDC);
        assertFalse(instant);
        skip(6 days);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.execute(id);
        skip(1 days);
        vault.execute(id);
        assertEq(usdc.balanceOf(maya), 150 * USDC);
    }

    function test_GuardianCancelsWaitingLoosening() public {
        vm.prank(owner);
        vault.proposeLimits(address(usdc), 1000 * USDC, 1_000_000 * USDC); // a thief tries to switch holds off
        vm.prank(owner);
        vault.proposeDelay(1 hours);
        vm.startPrank(g1);
        vault.cancelPendingLimits(address(usdc));
        vault.cancelPendingDelay();
        vm.stopPrank();
        skip(DELAY);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.applyLimits(address(usdc));
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.applyDelay();
        (, uint256 holdAbove) = vault.limits(address(usdc));
        assertEq(holdAbove, 500 * USDC);
        assertEq(vault.delay(), DELAY);
    }

    function test_DelayMustBeSensible() public {
        vm.startPrank(owner);
        vm.expectRevert(FortWalletVault.BadConfig.selector);
        vault.proposeDelay(10 minutes);
        vm.expectRevert(FortWalletVault.BadConfig.selector);
        vault.proposeDelay(31 days);
        vm.stopPrank();
    }

    function test_LimitResetsNextDay() public {
        _trust(maya);
        vm.startPrank(owner);
        vault.send(address(usdc), maya, 500 * USDC);
        vault.send(address(usdc), maya, 500 * USDC);
        vm.stopPrank();
        skip(1 days);
        vm.prank(owner);
        (, bool instant) = vault.send(address(usdc), maya, 500 * USDC);
        assertTrue(instant);
    }

    function test_NewAddressWaitsThenAnyoneCanRelease() public {
        vm.prank(owner);
        (uint256 id,) = vault.send(address(usdc), thief, 100 * USDC);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.execute(id);
        skip(DELAY);
        vm.prank(thief);
        vault.execute(id);
        assertEq(usdc.balanceOf(thief), 100 * USDC);
        vm.expectRevert(FortWalletVault.AlreadyDone.selector);
        vault.execute(id);
    }

    function test_GuardianCancelsHeldWithdrawal() public {
        vm.prank(owner);
        (uint256 id,) = vault.send(address(usdc), thief, 1200 * USDC);
        vm.prank(g2);
        vault.cancel(id);
        skip(DELAY);
        vm.expectRevert(FortWalletVault.AlreadyDone.selector);
        vault.execute(id);
        assertEq(usdc.balanceOf(address(vault)), 2450 * USDC);
    }

    function test_NativeEthFollowsSameRules() public {
        vm.prank(owner);
        (uint256 id, bool instant) = vault.send(address(0), thief, 0.5 ether);
        assertFalse(instant);
        assertEq(address(vault).balance, 1 ether);
        skip(DELAY);
        vault.execute(id);
        assertEq(thief.balance, 0.5 ether);
    }

    // ------------------------------------------------------------ access

    function test_OnlyOwnerSends() public {
        vm.prank(thief);
        vm.expectRevert(FortWalletVault.NotOwner.selector);
        vault.send(address(usdc), thief, 1);
        vm.prank(g1);
        vm.expectRevert(FortWalletVault.NotOwner.selector);
        vault.send(address(usdc), g1, 1);
    }

    function test_StrangersCannotCancelOrFreeze() public {
        vm.prank(owner);
        (uint256 id,) = vault.send(address(usdc), maya, 1);
        vm.startPrank(thief);
        vm.expectRevert(FortWalletVault.NotOwnerOrGuardian.selector);
        vault.cancel(id);
        vm.expectRevert(FortWalletVault.NotOwnerOrGuardian.selector);
        vault.freeze();
        vm.stopPrank();
    }

    // ------------------------------------------------------------ freezing

    function test_GuardianFreezeBeatsStolenKey() public {
        vm.prank(owner);
        (uint256 id,) = vault.send(address(usdc), thief, 100 * USDC);
        vm.prank(g1);
        vault.freeze();

        vm.prank(owner);
        vm.expectRevert(FortWalletVault.IsFrozen.selector);
        vault.send(address(usdc), maya, 1);

        skip(DELAY);
        vm.expectRevert(FortWalletVault.IsFrozen.selector);
        vault.execute(id); // held money stays put while frozen
        vm.prank(g1);
        vault.cancel(id); // and the guardian has the time to cancel it
        assertEq(usdc.balanceOf(thief), 0);
    }

    /// Audit H-2: one guardian alone can no longer keep the vault frozen forever.
    function test_SingleGuardianFreezeExpiresAndCannotLoop() public {
        vm.prank(g1);
        vault.freeze();
        assertTrue(vault.frozen());
        skip(7 days);
        assertFalse(vault.frozen());
        vm.prank(g1);
        vm.expectRevert(FortWalletVault.FreezeCooldown.selector);
        vault.freeze();
        skip(23 days); // 30 days after its first freeze
        vm.prank(g1);
        vault.freeze();
        assertTrue(vault.frozen());
    }

    /// Several honest guardians can keep a stolen key stopped longer, one after another.
    function test_GuardiansTakeTurnsToKeepFrozen() public {
        vm.prank(g1);
        vault.freeze();
        skip(6 days);
        vm.prank(g2);
        vault.freeze();
        skip(6 days);
        assertTrue(vault.frozen());
    }

    function test_OwnerFreezeNeedsDelayToLift() public {
        vm.startPrank(owner);
        vault.freeze();
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.unfreeze();
        vault.requestUnfreeze();
        skip(DELAY);
        vault.unfreeze();
        vm.stopPrank();
        assertFalse(vault.frozen());
    }

    function test_NoConfirmationWhileFrozen() public {
        vm.prank(owner);
        vault.proposeTrusted(thief);
        vm.prank(g1);
        vault.freeze();
        skip(DELAY);
        vm.expectRevert(FortWalletVault.IsFrozen.selector);
        vault.confirmTrusted(thief);
    }

    // ------------------------------------------------------------ configuration

    function test_TighteningInstantLooseningWaits() public {
        vm.startPrank(owner);
        vault.proposeLimits(address(usdc), 100 * USDC, 50 * USDC);
        vault.proposeDelay(72 hours);
        vm.stopPrank();
        (uint256 limit, uint256 holdAbove) = vault.limits(address(usdc));
        assertEq(limit, 100 * USDC);
        assertEq(holdAbove, 50 * USDC);
        assertEq(vault.delay(), 72 hours);

        vm.startPrank(owner);
        vault.proposeLimits(address(usdc), 5000 * USDC, 2000 * USDC);
        vault.proposeDelay(1 hours);
        vm.stopPrank();
        (limit,) = vault.limits(address(usdc));
        assertEq(limit, 100 * USDC);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.applyLimits(address(usdc));
        skip(72 hours); // the current delay, not the new one
        vault.applyLimits(address(usdc));
        vault.applyDelay();
        (limit, holdAbove) = vault.limits(address(usdc));
        assertEq(limit, 5000 * USDC);
        assertEq(holdAbove, 2000 * USDC);
        assertEq(vault.delay(), 1 hours);
    }

    function test_ThiefCannotTrustOwnAddressInstantly() public {
        vm.prank(owner);
        vault.proposeTrusted(thief);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.confirmTrusted(thief);
        vm.prank(g3);
        vault.removeTrusted(thief);
        skip(DELAY);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.confirmTrusted(thief);
        assertFalse(vault.trusted(thief));
    }

    // ------------------------------------------------------------ approvals

    /// Audit C-1: the vault has no way to grant a standing approval any more.
    function test_NoStandingApprovalFunction() public {
        vm.prank(owner);
        (bool ok,) = address(vault).call(
            abi.encodeWithSignature("approveCapped(address,address,uint256,uint64)", address(usdc), thief, 100 * USDC, 1 days)
        );
        assertFalse(ok);
        assertEq(usdc.allowance(address(vault), thief), 0);
    }

    function test_GuardianRevokesManyInOneGo() public {
        vm.startPrank(address(vault)); // leftover allowances, e.g. from a token that refused a reset
        usdc.approve(maya, 100 * USDC);
        usdc.approve(thief, 50 * USDC);
        vm.stopPrank();
        address[] memory tokens = new address[](2);
        address[] memory spenders = new address[](2);
        (tokens[0], tokens[1]) = (address(usdc), address(usdc));
        (spenders[0], spenders[1]) = (maya, thief);
        vm.prank(g1);
        vault.revokeMany(tokens, spenders);
        assertEq(usdc.allowance(address(vault), maya), 0);
        assertEq(usdc.allowance(address(vault), thief), 0);
    }

    // ------------------------------------------------------------ recovery

    function test_TwoGuardiansRestoreAccessAfter48h() public {
        vm.prank(g1);
        vault.voteRecovery(newPhone);
        vm.expectRevert(FortWalletVault.NoRecovery.selector);
        vault.completeRecovery();
        vm.prank(g3);
        vault.voteRecovery(newPhone);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.completeRecovery();
        skip(48 hours);
        vault.completeRecovery();
        assertEq(vault.owner(), newPhone);
        vm.prank(newPhone);
        vault.send(address(usdc), maya, 10 * USDC);
    }

    function test_SameGuardianCannotVoteTwice() public {
        vm.startPrank(g1);
        vault.voteRecovery(newPhone);
        vault.voteRecovery(newPhone);
        vm.stopPrank();
        (,, uint8 approvals,) = vault.recovery();
        assertEq(approvals, 1);
    }

    function test_OwnerStopsFakeRecovery() public {
        vm.prank(g1);
        vault.voteRecovery(thief);
        vm.prank(g2);
        vault.voteRecovery(thief);
        vm.prank(owner);
        vault.cancelRecovery(); // request
        skip(24 hours);
        vm.prank(owner);
        vault.cancelRecovery(); // takes effect
        skip(24 hours);
        vm.expectRevert(FortWalletVault.NoRecovery.selector);
        vault.completeRecovery();
        assertEq(vault.owner(), owner);
    }

    // ------------------------------------------------------------ fuzz

    /// Any send to an address that was never trusted is held, whatever the amount.
    /// Above the user's own threshold, a send is held whatever the threshold and amount.
    function testFuzz_AboveThresholdAlwaysHeld(uint256 threshold, uint256 amount) public {
        threshold = bound(threshold, 1, 2000 * USDC);
        amount = bound(amount, threshold + 1, 2450 * USDC);
        vm.prank(owner);
        vault.proposeLimits(address(usdc), 1000 * USDC, threshold < 500 * USDC ? threshold : 500 * USDC);
        (, uint256 holdAbove) = vault.limits(address(usdc));
        vm.assume(amount > holdAbove);
        _trust(maya);
        vm.prank(owner);
        (, bool instant) = vault.send(address(usdc), maya, amount);
        assertFalse(instant);
        assertEq(usdc.balanceOf(maya), 0);
    }

    function testFuzz_UntrustedAlwaysHeld(address to, uint256 amount) public {
        vm.assume(to != address(0) && to != address(vault));
        amount = bound(amount, 1, 2450 * USDC);
        vm.prank(owner);
        (uint256 id, bool instant) = vault.send(address(usdc), to, amount);
        assertFalse(instant);
        assertTrue(_held(id));
        assertEq(usdc.balanceOf(address(vault)), 2450 * USDC);
    }

    /// Nobody but the owner can start a payment, whoever they are.
    function testFuzz_OnlyOwnerCanSend(address caller) public {
        vm.assume(caller != owner);
        vm.prank(caller);
        vm.expectRevert(FortWalletVault.NotOwner.selector);
        vault.send(address(usdc), caller, 1);
    }
}

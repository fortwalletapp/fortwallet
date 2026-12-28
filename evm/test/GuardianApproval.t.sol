// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortWalletVault} from "../src/FortWalletVault.sol";
import {MockToken} from "./MockToken.sol";
import {Lim} from "./Lim.sol";

/// A guardian can approve a trusted address the owner proposed, so it works at once.
contract GuardianApprovalTest is Test {
    FortWalletVault vault;
    MockToken usdc;
    address owner = makeAddr("owner");
    address g1 = makeAddr("g1");
    address g2 = makeAddr("g2");
    address emergency = makeAddr("emergency");
    address maya = makeAddr("maya");
    address thief = makeAddr("thief");
    uint256 constant USDC = 1e6;

    function setUp() public {
        usdc = new MockToken();
        vault = new FortWalletVault(owner, Lim.two(g1, g2), 1, Lim.one(address(usdc)), Lim.one(1000 * USDC), Lim.one(500 * USDC), 24 hours, emergency, address(0));
        usdc.mint(address(vault), 5000 * USDC);
    }

    function test_GuardianApprovalMakesItTrustedAtOnce() public {
        vm.prank(owner);
        vault.proposeTrusted(maya);
        vm.prank(g2);
        vault.approveTrusted(maya);
        assertTrue(vault.trusted(maya));
        assertEq(vault.trustedEta(maya), 0);
        vm.prank(owner);
        (, bool instant) = vault.send(address(usdc), maya, 100 * USDC);
        assertTrue(instant, "within limits, to the approved address: instant");
        assertEq(usdc.balanceOf(maya), 100 * USDC);
    }

    function test_LimitsStillApply() public {
        vm.prank(owner);
        vault.proposeTrusted(maya);
        vm.prank(g1);
        vault.approveTrusted(maya);
        vm.prank(owner);
        (, bool instant) = vault.send(address(usdc), maya, 600 * USDC); // above the 500 per send
        assertFalse(instant);
    }

    function test_OnlyAProposedAddress() public {
        vm.prank(g1);
        vm.expectRevert(FortWalletVault.NotProposed.selector);
        vault.approveTrusted(thief); // the owner never proposed it
    }

    function test_OnlyGuardians() public {
        vm.prank(owner);
        vault.proposeTrusted(thief);
        vm.prank(owner); // the stolen owner key alone cannot fast-track
        vm.expectRevert(FortWalletVault.NotGuardian.selector);
        vault.approveTrusted(thief);
        vm.prank(thief);
        vm.expectRevert(FortWalletVault.NotGuardian.selector);
        vault.approveTrusted(thief);
        assertFalse(vault.trusted(thief));
    }

    function test_GuardianCannotFastTrackItself() public {
        vm.prank(owner);
        vault.proposeTrusted(g1);
        vm.prank(g1);
        vm.expectRevert(FortWalletVault.BadConfig.selector);
        vault.approveTrusted(g1);
        vm.prank(g2);
        vault.approveTrusted(g1); // another guardian can
        assertTrue(vault.trusted(g1));
    }

    function test_NotWhileFrozen() public {
        vm.prank(owner);
        vault.proposeTrusted(maya);
        vm.prank(g1);
        vault.freeze();
        vm.prank(g2);
        vm.expectRevert(FortWalletVault.IsFrozen.selector);
        vault.approveTrusted(maya);
    }
}

/// A guardian can approve a held payment, so it leaves at once.
contract GuardianPaymentApprovalTest is Test {
    FortWalletVault vault;
    MockToken usdc;
    address owner = makeAddr("owner");
    address g1 = makeAddr("g1");
    address g2 = makeAddr("g2");
    address emergency = makeAddr("emergency");
    address shop = makeAddr("shop");
    uint256 constant USDC = 1e6;

    function setUp() public {
        usdc = new MockToken();
        vault = new FortWalletVault(owner, Lim.two(g1, g2), 1, Lim.one(address(usdc)), Lim.one(1000 * USDC), Lim.one(500 * USDC), 24 hours, emergency, address(0));
        usdc.mint(address(vault), 5000 * USDC);
        vm.deal(address(vault), 1 ether);
    }

    function _held(address to, uint256 amount) internal returns (uint256 id) {
        vm.prank(owner);
        (id,) = vault.send(address(usdc), to, amount);
    }

    function test_GuardianApprovedPaymentLeavesAtOnce() public {
        uint256 id = _held(shop, 3000 * USDC); // new address and above the limits: held 24 h
        vm.prank(g1);
        vault.approveTransfer(id);
        assertEq(usdc.balanceOf(shop), 3000 * USDC);
        vm.expectRevert(FortWalletVault.AlreadyDone.selector);
        vault.execute(id);
    }

    function test_NativeEthToo() public {
        vm.prank(owner);
        (uint256 id,) = vault.send(address(0), shop, 0.5 ether);
        vm.prank(g2);
        vault.approveTransfer(id);
        assertEq(shop.balance, 0.5 ether);
    }

    function test_OwnerKeyAloneCannotSkipTheWait() public {
        uint256 id = _held(shop, 3000 * USDC);
        vm.prank(owner);
        vm.expectRevert(FortWalletVault.NotGuardian.selector);
        vault.approveTransfer(id);
        vm.prank(shop);
        vm.expectRevert(FortWalletVault.NotGuardian.selector);
        vault.approveTransfer(id);
        assertEq(usdc.balanceOf(shop), 0);
    }

    function test_GuardianCannotApprovePaymentToItself() public {
        uint256 id = _held(g1, 3000 * USDC);
        vm.prank(g1);
        vm.expectRevert(FortWalletVault.BadConfig.selector);
        vault.approveTransfer(id);
    }

    function test_CancelledOrExpiredCannotBeApproved() public {
        uint256 id = _held(shop, 3000 * USDC);
        vm.prank(g2);
        vault.cancel(id);
        vm.prank(g1);
        vm.expectRevert(FortWalletVault.AlreadyDone.selector);
        vault.approveTransfer(id);
        uint256 id2 = _held(shop, 3000 * USDC);
        skip(24 hours + 14 days + 1); // audit I-5
        vm.prank(g1);
        vm.expectRevert(FortWalletVault.Expired.selector);
        vault.approveTransfer(id2);
    }

    function test_NotWhileFrozen() public {
        uint256 id = _held(shop, 3000 * USDC);
        vm.prank(g2);
        vault.freeze();
        vm.prank(g1);
        vm.expectRevert(FortWalletVault.IsFrozen.selector);
        vault.approveTransfer(id);
    }
}

/// Changing the amounts or the waiting time: looser waits 3 days, or applies at once with a guardian's approval.
contract SettingsApprovalTest is Test {
    FortWalletVault vault;
    MockToken usdc;
    address owner = makeAddr("owner");
    address g1 = makeAddr("g1");
    address g2 = makeAddr("g2");
    address emergency = makeAddr("emergency");
    uint256 constant USDC = 1e6;

    function setUp() public {
        usdc = new MockToken();
        vault = new FortWalletVault(owner, Lim.two(g1, g2), 1, Lim.one(address(usdc)), Lim.one(1000 * USDC), Lim.one(500 * USDC), 24 hours, emergency, address(0));
    }

    function test_LooserLimitsWaitThreeDays() public {
        vm.prank(owner);
        vault.proposeLimits(address(usdc), 5000 * USDC, 2000 * USDC);
        skip(3 days - 1);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.applyLimits(address(usdc));
        skip(1);
        vault.applyLimits(address(usdc));
        (uint256 d,) = vault.limits(address(usdc));
        assertEq(d, 5000 * USDC);
    }

    function test_GuardianApprovesLimitsAtOnce() public {
        vm.prank(owner);
        vault.proposeLimits(address(usdc), 5000 * USDC, 2000 * USDC);
        vm.prank(g2);
        vault.approveLimits(address(usdc), 5000 * USDC, 2000 * USDC);
        (uint256 d, uint256 h) = vault.limits(address(usdc));
        assertEq(d, 5000 * USDC);
        assertEq(h, 2000 * USDC);
        (, uint64 eta) = vault.pendingLimits(address(usdc));
        assertEq(eta, 0);
    }

    function test_ShorterDelayWaitsThreeDaysOrGuardian() public {
        vm.prank(owner);
        vault.proposeDelay(2 days); // longer: at once
        assertEq(vault.delay(), 2 days);
        vm.prank(owner);
        vault.proposeDelay(1 hours);
        assertEq(vault.pendingDelayEta(), uint64(block.timestamp) + 3 days);
        vm.prank(g1);
        vault.approveDelay(1 hours);
        assertEq(vault.delay(), 1 hours);
    }

    function test_UserDelayLongerThanThreeDaysStillApplies() public {
        vm.prank(owner);
        vault.proposeDelay(10 days);
        vm.prank(owner);
        vault.proposeLimits(address(usdc), 5000 * USDC, 2000 * USDC);
        (, uint64 eta) = vault.pendingLimits(address(usdc));
        assertEq(eta, uint64(block.timestamp) + 10 days);
    }

    function test_OwnerKeyAloneCannotApprove() public {
        vm.prank(owner);
        vault.proposeLimits(address(usdc), 5000 * USDC, 2000 * USDC);
        vm.prank(owner);
        vm.expectRevert(FortWalletVault.NotGuardian.selector);
        vault.approveLimits(address(usdc), 5000 * USDC, 2000 * USDC);
        vm.prank(g1);
        vm.expectRevert(FortWalletVault.NotProposed.selector);
        vault.approveDelay(1 hours);
    }

    function test_TighterStillAtOnce() public {
        vm.prank(owner);
        vault.proposeLimits(address(usdc), 100 * USDC, 50 * USDC);
        (uint256 d,) = vault.limits(address(usdc));
        assertEq(d, 100 * USDC);
    }
}

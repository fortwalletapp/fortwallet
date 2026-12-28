// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortWalletVault} from "../src/FortWalletVault.sol";
import {FeeRegistry} from "../src/FeeRegistry.sol";
import {MockToken} from "./MockToken.sol";
import {Lim} from "./Lim.sol";
import {MockRouter} from "./MockRouter.sol";

contract BrokenRegistry {
    function swapFee(address) external pure returns (uint16, address) {
        revert("down");
    }
}

contract GreedyRegistry {
    address public to;
    constructor(address t) { to = t; }
    function swapFee(address) external view returns (uint256, address) {
        return (5_000, to); // claims 50 %
    }
}

contract FeesTest is Test {
    FortWalletVault vault;
    FeeRegistry registry;
    MockToken usdc;
    MockToken link;
    MockRouter router;

    address owner = makeAddr("owner");
    address g1 = makeAddr("guardian1");
    address g2 = makeAddr("guardian2");
    address g3 = makeAddr("guardian3");
    address emergency = makeAddr("emergencyKeyOnPaper");
    address admin = makeAddr("feeAdminMultisig");
    address attester = makeAddr("referralBackend");
    address treasury = makeAddr("treasury");

    uint256 constant USDC = 1e6;
    uint64 constant DELAY = 24 hours;

    function _vault(address reg) internal returns (FortWalletVault v) {
        address[] memory gs = new address[](3);
        (gs[0], gs[1], gs[2]) = (g1, g2, g3);
        v = new FortWalletVault(owner, gs, 2, Lim.two(address(usdc), address(0)), Lim.two(1000 * USDC, 1000 * USDC), Lim.two(500 * USDC, 500 * USDC), DELAY, emergency, reg);
        usdc.mint(address(v), 2450 * USDC);
        vm.prank(owner);
        v.proposeRouter(address(router));
        skip(DELAY);
        v.confirmRouter(address(router));
    }

    function setUp() public {
        usdc = new MockToken();
        link = new MockToken();
        router = new MockRouter();
        registry = new FeeRegistry(admin, attester, treasury, 80, 5);
        vault = _vault(address(registry));
    }

    function _buy(FortWalletVault v, uint256 spend) internal returns (uint256 out) {
        (uint256 fee,) = v.swapFeeFor(spend);
        uint256 net = spend - fee;
        bytes memory d = abi.encodeCall(MockRouter.swap, (address(usdc), net, address(link), 1 ether, 0));
        vm.prank(owner);
        (, out) = v.swap(address(router), address(usdc), spend, address(link), 1, d);
    }

    function _refer(address referrer, uint256 n) internal {
        for (uint256 i; i < n; i++) {
            vm.prank(attester);
            registry.recordReferral(referrer, address(uint160(0xF00 + i)));
        }
    }

    function test_SwapPays08PercentToTreasury() public {
        _buy(vault, 100 * USDC);
        assertEq(usdc.balanceOf(treasury), 800_000); // 0.80 USDC
        assertEq(usdc.balanceOf(address(vault)), 2350 * USDC); // user spent exactly 100 in total
        assertEq(usdc.allowance(address(vault), address(router)), 0);
    }

    function test_FourReferralsStillPay() public {
        _refer(address(vault), 4);
        _buy(vault, 100 * USDC);
        assertEq(usdc.balanceOf(treasury), 800_000);
    }

    function test_FiveReferralsMakeSwapsFree() public {
        _refer(address(vault), 5);
        assertTrue(registry.isFeeFree(address(vault)));
        _buy(vault, 100 * USDC);
        assertEq(usdc.balanceOf(treasury), 0);
        assertEq(usdc.balanceOf(address(vault)), 2350 * USDC);
    }

    function test_OnlyAttesterRecordsReferrals() public {
        vm.prank(owner);
        vm.expectRevert(FeeRegistry.NotAttester.selector);
        registry.recordReferral(address(vault), address(0xBEEF));
    }

    function test_ReferredAccountCountsOnce() public {
        vm.startPrank(attester);
        registry.recordReferral(address(vault), address(0xBEEF));
        vm.expectRevert(FeeRegistry.AlreadyReferred.selector);
        registry.recordReferral(address(vault), address(0xBEEF));
        vm.expectRevert(FeeRegistry.AlreadyReferred.selector);
        registry.recordReferral(address(0xCAFE), address(0xBEEF)); // and for one referrer only
        vm.stopPrank();
        assertEq(registry.referralCount(address(vault)), 1);
    }

    function test_NoSelfOrMutualReferral() public {
        vm.startPrank(attester);
        vm.expectRevert(FeeRegistry.BadReferral.selector);
        registry.recordReferral(address(vault), address(vault));
        registry.recordReferral(address(0xA), address(0xB));
        vm.expectRevert(FeeRegistry.BadReferral.selector);
        registry.recordReferral(address(0xB), address(0xA));
        vm.stopPrank();
    }

    function test_FeeChangeWaitsSevenDaysAndIsCapped() public {
        vm.startPrank(admin);
        vm.expectRevert(FeeRegistry.BadFee.selector);
        registry.proposeFeeChange(101, 5, treasury); // above 1 %
        vm.expectRevert(FeeRegistry.BadFee.selector);
        registry.proposeFeeChange(80, 6, treasury); // cannot take free swaps away
        registry.proposeFeeChange(50, 5, treasury);
        vm.stopPrank();
        vm.expectRevert(FeeRegistry.TooEarly.selector);
        registry.applyFeeChange();
        skip(7 days);
        registry.applyFeeChange();
        assertEq(registry.feeBps(), 50);
    }

    function test_VaultCapsAGreedyRegistryAt1Percent() public {
        FortWalletVault v = _vault(address(new GreedyRegistry(treasury)));
        _buy(v, 100 * USDC);
        assertEq(usdc.balanceOf(treasury), 1 * USDC);
    }

    function test_BrokenRegistryDoesNotBlockBuys() public {
        FortWalletVault v = _vault(address(new BrokenRegistry()));
        uint256 out = _buy(v, 100 * USDC);
        assertEq(out, 1 ether);
        assertEq(usdc.balanceOf(treasury), 0);
    }

    function test_SendsPayNoFee() public {
        vm.prank(owner);
        (uint256 id,) = vault.send(address(usdc), g1, 600 * USDC); // above the 500 hold threshold: waits first
        skip(DELAY);
        vault.execute(id);
        assertEq(usdc.balanceOf(g1), 600 * USDC);
        assertEq(usdc.balanceOf(treasury), 0);
    }

    function test_HeldBuyPaysFeeWhenItRuns() public {
        uint256 spend = 2000 * USDC; // above the 500 hold threshold
        (uint256 fee,) = vault.swapFeeFor(spend);
        bytes memory d = abi.encodeCall(MockRouter.swap, (address(usdc), spend - fee, address(link), 1 ether, 0));
        vm.prank(owner);
        (uint256 id,) = vault.swap(address(router), address(usdc), spend, address(link), 1, d);
        assertEq(usdc.balanceOf(treasury), 0); // nothing taken while it waits
        skip(DELAY);
        vm.prank(owner);
        vault.executeSwap(id, d);
        assertEq(usdc.balanceOf(treasury), 16 * USDC);
    }
}

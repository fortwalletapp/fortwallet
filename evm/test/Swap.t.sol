// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortWalletVault} from "../src/FortWalletVault.sol";
import {MockToken} from "./MockToken.sol";
import {Lim} from "./Lim.sol";
import {MockRouter} from "./MockRouter.sol";

contract SwapTest is Test {
    FortWalletVault vault;
    MockToken usdc;
    MockToken link;
    MockRouter router;
    MockRouter scamRouter;

    address owner = makeAddr("owner");
    address g1 = makeAddr("guardian1");
    address g2 = makeAddr("guardian2");
    address g3 = makeAddr("guardian3");
    address emergency = makeAddr("emergencyKeyOnPaper");

    uint256 constant USDC = 1e6;
    uint64 constant DELAY = 24 hours;

    function setUp() public {
        usdc = new MockToken();
        link = new MockToken();
        router = new MockRouter();
        scamRouter = new MockRouter();
        address[] memory gs = new address[](3);
        (gs[0], gs[1], gs[2]) = (g1, g2, g3);
        vault = new FortWalletVault(owner, gs, 2, Lim.two(address(usdc), address(0)), Lim.two(1000 * USDC, 1000 * USDC), Lim.two(500 * USDC, 500 * USDC), DELAY, emergency, address(0));
        usdc.mint(address(vault), 2450 * USDC);
        vm.prank(owner);
        vault.proposeRouter(address(router));
        skip(DELAY);
        vault.confirmRouter(address(router));
    }

    function _data(uint256 amountIn, uint256 amountOut, uint256 greedy) internal view returns (bytes memory) {
        return abi.encodeCall(MockRouter.swap, (address(usdc), amountIn, address(link), amountOut, greedy));
    }

    function test_BuyLandsInVaultWithNoAllowanceLeft() public {
        vm.prank(owner);
        (, uint256 out) = vault.swap(address(router), address(usdc), 200 * USDC, address(link), 9 ether, _data(200 * USDC, 10 ether, 0));
        assertEq(out, 10 ether);
        assertEq(link.balanceOf(address(vault)), 10 ether);
        assertEq(usdc.balanceOf(address(vault)), 2250 * USDC);
        assertEq(usdc.allowance(address(vault), address(router)), 0);
    }

    function test_LargeBuyWaitsLikeASend() public {
        bytes memory d = _data(2000 * USDC, 100 ether, 0);
        vm.prank(owner);
        (uint256 id, uint256 out) = vault.swap(address(router), address(usdc), 2000 * USDC, address(link), 90 ether, d);
        assertEq(out, 0);
        assertEq(link.balanceOf(address(vault)), 0);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vm.prank(owner);
        vault.executeSwap(id, d);
        skip(DELAY);
        vm.prank(owner);
        vault.executeSwap(id, d);
        assertEq(link.balanceOf(address(vault)), 100 ether);
    }

    function test_HeldBuyCancelledByGuardian() public {
        bytes memory d = _data(2000 * USDC, 1, 0);
        vm.prank(owner); // a thief tries to dump everything for 1 wei
        (uint256 id,) = vault.swap(address(router), address(usdc), 2000 * USDC, address(link), 1, d);
        vm.prank(g1);
        vault.cancelSwap(id);
        skip(DELAY);
        vm.expectRevert(FortWalletVault.AlreadyDone.selector);
        vm.prank(owner);
        vault.executeSwap(id, d);
        assertEq(usdc.balanceOf(address(vault)), 2450 * USDC);
    }

    function test_HeldBuyNeedsSameRouterData() public {
        vm.prank(owner);
        (uint256 id,) = vault.swap(address(router), address(usdc), 2000 * USDC, address(link), 1, _data(2000 * USDC, 100 ether, 0));
        skip(DELAY);
        vm.expectRevert(FortWalletVault.BadConfig.selector);
        vm.prank(owner);
        vault.executeSwap(id, _data(2000 * USDC, 1, 0)); // different terms than the ones queued
    }

    function test_BuysCountAgainstDailyLimit() public {
        vm.startPrank(owner);
        vault.swap(address(router), address(usdc), 500 * USDC, address(link), 1, _data(500 * USDC, 1 ether, 0));
        vault.swap(address(router), address(usdc), 500 * USDC, address(link), 1, _data(500 * USDC, 1 ether, 0));
        (uint256 id, uint256 out) = vault.swap(address(router), address(usdc), 1 * USDC, address(link), 1, _data(1 * USDC, 1, 0));
        vm.stopPrank();
        assertEq(out, 0); // queued: over the daily limit
        assertEq(id, 0);
    }

    function test_TooLittleOutReverts() public {
        vm.prank(owner);
        vm.expectRevert(FortWalletVault.SlippageExceeded.selector);
        vault.swap(address(router), address(usdc), 200 * USDC, address(link), 11 ether, _data(200 * USDC, 10 ether, 0));
    }

    function test_RouterCannotTakeMoreThanApproved() public {
        vm.prank(owner);
        vm.expectRevert(); // the exact approval makes the extra pull fail
        vault.swap(address(router), address(usdc), 200 * USDC, address(link), 1, _data(200 * USDC, 10 ether, 1));
    }

    function test_UnapprovedRouterRefused() public {
        vm.prank(owner);
        vm.expectRevert(FortWalletVault.RouterNotAllowed.selector);
        vault.swap(address(scamRouter), address(usdc), 200 * USDC, address(link), 1, _data(200 * USDC, 10 ether, 0));
    }

    function test_ThiefCannotApproveRouterInstantly() public {
        vm.prank(owner);
        vault.proposeRouter(address(scamRouter));
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.confirmRouter(address(scamRouter));
        vm.prank(g1);
        vault.removeRouter(address(scamRouter));
        skip(DELAY);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.confirmRouter(address(scamRouter));
    }

    function test_FrozenVaultCannotBuy() public {
        vm.prank(g2);
        vault.freeze();
        vm.prank(owner);
        vm.expectRevert(FortWalletVault.IsFrozen.selector);
        vault.swap(address(router), address(usdc), 1 * USDC, address(link), 1, _data(1 * USDC, 1, 0));
    }

    function test_OnlyOwnerBuys() public {
        vm.prank(g3);
        vm.expectRevert(FortWalletVault.NotOwner.selector);
        vault.swap(address(router), address(usdc), 1 * USDC, address(link), 1, _data(1 * USDC, 1, 0));
    }

    function test_GuardianPullsRouter() public {
        vm.prank(g3);
        vault.removeRouter(address(router));
        vm.prank(owner);
        vm.expectRevert(FortWalletVault.RouterNotAllowed.selector);
        vault.swap(address(router), address(usdc), 1 * USDC, address(link), 1, _data(1 * USDC, 1, 0));
    }
}

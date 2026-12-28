// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortWalletVault} from "../src/FortWalletVault.sol";
import {MockToken} from "./MockToken.sol";
import {Lim} from "./Lim.sol";
import {MockBridge} from "./MockBridge.sol";

contract BridgeTest is Test {
    FortWalletVault vault;
    MockToken usdc;
    MockBridge bridge;
    MockBridge fakeBridge;

    address owner = makeAddr("owner");
    address g1 = makeAddr("guardian1");
    address g2 = makeAddr("guardian2");
    address g3 = makeAddr("guardian3");
    address thief = makeAddr("thief");
    address emergency = makeAddr("emergencyKeyOnPaper");

    uint256 constant USDC = 1e6;
    uint64 constant DELAY = 24 hours;
    uint64 constant BASE = 8453;
    uint64 constant SOLANA = 1_399_811_149; // any agreed id; the adapter maps it
    bytes32 constant MY_BASE_VAULT = bytes32(uint256(uint160(0xBA5E)));
    bytes32 constant MY_SOLANA_VAULT = keccak256("my-solana-vault-pda");

    function setUp() public {
        usdc = new MockToken();
        bridge = new MockBridge();
        fakeBridge = new MockBridge();
        address[] memory gs = new address[](3);
        (gs[0], gs[1], gs[2]) = (g1, g2, g3);
        vault = new FortWalletVault(owner, gs, 2, Lim.two(address(usdc), address(0)), Lim.two(1000 * USDC, 1000 * USDC), Lim.two(500 * USDC, 500 * USDC), DELAY, emergency, address(0));
        usdc.mint(address(vault), 2450 * USDC);
        vm.deal(address(vault), 1 ether);

        vm.startPrank(owner);
        vault.proposeBridge(address(bridge));
        vault.proposeTwinVault(BASE, MY_BASE_VAULT);
        vault.proposeTwinVault(SOLANA, MY_SOLANA_VAULT);
        vm.stopPrank();
        skip(DELAY);
        vault.confirmBridge(address(bridge));
        vault.confirmTwinVault(BASE);
        vault.confirmTwinVault(SOLANA);
    }

    function test_SmallMoveGoesToOwnTwinVaultInstantly() public {
        vm.prank(owner);
        (, bool instant) = vault.moveToChain(address(usdc), 200 * USDC, BASE, address(bridge));
        assertTrue(instant);
        (address token, uint256 amount, uint64 dst, bytes32 dstVault) = bridge.calls(0);
        assertEq(token, address(usdc));
        assertEq(amount, 200 * USDC);
        assertEq(dst, BASE);
        assertEq(dstVault, MY_BASE_VAULT); // never anything else
        assertEq(usdc.allowance(address(vault), address(bridge)), 0); // no allowance left behind
    }

    function test_LargeMoveIsHeldAndCancellable() public {
        vm.prank(owner);
        (uint256 id, bool instant) = vault.moveToChain(address(usdc), 1200 * USDC, SOLANA, address(bridge));
        assertFalse(instant);
        assertEq(bridge.callCount(), 0);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.execute(id);
        vm.prank(g3);
        vault.cancel(id);
        skip(DELAY);
        vm.expectRevert(FortWalletVault.AlreadyDone.selector);
        vault.execute(id);
        assertEq(usdc.balanceOf(address(vault)), 2450 * USDC);
    }

    function test_HeldMoveReleasesAfterDelay() public {
        vm.prank(owner);
        (uint256 id,) = vault.moveToChain(address(usdc), 1200 * USDC, SOLANA, address(bridge));
        skip(DELAY);
        vault.execute(id);
        (,, uint64 dst, bytes32 dstVault) = bridge.calls(0);
        assertEq(dst, SOLANA);
        assertEq(dstVault, MY_SOLANA_VAULT);
        assertEq(usdc.balanceOf(address(bridge)), 1200 * USDC);
    }

    function test_UnknownBridgeRefused() public {
        vm.prank(owner);
        vm.expectRevert(FortWalletVault.BridgeNotAllowed.selector);
        vault.moveToChain(address(usdc), 10 * USDC, BASE, address(fakeBridge));
    }

    function test_ChainWithoutTwinVaultRefused() public {
        vm.prank(owner);
        vm.expectRevert(FortWalletVault.NoTwinVault.selector);
        vault.moveToChain(address(usdc), 10 * USDC, 42161, address(bridge));
    }

    function test_ThiefCannotAddBridgeOrTwinInstantly() public {
        vm.startPrank(owner); // the key is stolen
        vault.proposeBridge(address(fakeBridge));
        vault.proposeTwinVault(BASE, bytes32(uint256(uint160(thief))));
        vm.stopPrank();
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.confirmBridge(address(fakeBridge));
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.confirmTwinVault(BASE);
        // a guardian sees the alert and kills both
        vm.startPrank(g1);
        vault.removeBridge(address(fakeBridge));
        vault.removeTwinVault(BASE);
        vm.stopPrank();
        skip(DELAY);
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.confirmBridge(address(fakeBridge));
        vm.expectRevert(FortWalletVault.TooEarly.selector);
        vault.confirmTwinVault(BASE);
        assertEq(vault.twinVault(BASE), bytes32(0));
    }

    function test_PulledBridgeBlocksHeldMove() public {
        vm.prank(owner);
        (uint256 id,) = vault.moveToChain(address(usdc), 1200 * USDC, BASE, address(bridge));
        vm.prank(g2);
        vault.removeBridge(address(bridge)); // news of a bridge hack
        skip(DELAY);
        vm.expectRevert(FortWalletVault.BridgeNotAllowed.selector);
        vault.execute(id);
        assertEq(usdc.balanceOf(address(vault)), 2450 * USDC);
    }

    function test_FrozenVaultCannotMove() public {
        vm.prank(g1);
        vault.freeze();
        vm.prank(owner);
        vm.expectRevert(FortWalletVault.IsFrozen.selector);
        vault.moveToChain(address(usdc), 10 * USDC, BASE, address(bridge));
    }

    function test_EthMovesWithValue() public {
        vm.prank(owner);
        // holdAbove is in each token's own units; 0.5 ether (5e17 wei) is far above 5e8, so it is held
        (uint256 id,) = vault.moveToChain(address(0), 0.5 ether, BASE, address(bridge));
        skip(DELAY);
        vault.execute(id);
        assertEq(address(bridge).balance, 0.5 ether);
    }

    function test_OnlyOwnerMoves() public {
        vm.prank(g1);
        vm.expectRevert(FortWalletVault.NotOwner.selector);
        vault.moveToChain(address(usdc), 10 * USDC, BASE, address(bridge));
    }

    /// Whatever the amount and chain, funds only ever reach our own twin vault.
    function testFuzz_DestinationIsAlwaysOwnVault(uint256 amount, bool toSolana) public {
        amount = bound(amount, 1, 2450 * USDC);
        uint64 dst = toSolana ? SOLANA : BASE;
        vm.prank(owner);
        (uint256 id, bool instant) = vault.moveToChain(address(usdc), amount, dst, address(bridge));
        if (!instant) {
            skip(DELAY);
            vault.execute(id);
        }
        (,,, bytes32 dstVault) = bridge.calls(0);
        assertEq(dstVault, toSolana ? MY_SOLANA_VAULT : MY_BASE_VAULT);
    }
}

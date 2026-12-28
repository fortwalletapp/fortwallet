// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortWalletVault} from "../src/FortWalletVault.sol";
import {FortWalletVaultFactory, CodeChunks} from "../src/FortWalletVaultFactory.sol";
import {MockToken} from "./MockToken.sol";
import {Lim} from "./Lim.sol";

contract FactoryTest is Test {
    FortWalletVaultFactory factory;
    MockToken usdc;
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address g1 = makeAddr("g1");
    address g2 = makeAddr("g2");
    address paper = makeAddr("paper");

    function setUp() public {
        factory = new FortWalletVaultFactory(address(0), CodeChunks.store(type(FortWalletVault).creationCode));
        usdc = new MockToken();
    }

    function _create(address who) internal returns (FortWalletVault v) {
        vm.prank(who);
        v = FortWalletVault(payable(factory.createVault(Lim.two(g1, g2), 1, Lim.one(address(usdc)), Lim.one(100e6), Lim.one(50e6), 24 hours, paper)));
    }

    function test_CallerIsAlwaysTheOwner() public {
        FortWalletVault v = _create(alice);
        assertEq(v.owner(), alice);
        assertEq(factory.vaultOf(alice), address(v));
        assertEq(v.delay(), 24 hours);
        (uint256 d, uint256 h) = v.limits(address(usdc));
        assertEq(d, 100e6);
        assertEq(h, 50e6);
        assertEq(v.emergencyKey(), paper);
        assertTrue(v.isGuardian(g1));
    }

    function test_OneVaultPerOwner() public {
        _create(alice);
        vm.prank(alice);
        vm.expectRevert(FortWalletVaultFactory.AlreadyHasVault.selector);
        factory.createVault(Lim.two(g1, g2), 1, Lim.one(address(usdc)), Lim.one(1), Lim.one(1), 24 hours, paper);
        FortWalletVault b = _create(bob);
        assertEq(b.owner(), bob);
        assertEq(factory.vaultCount(), 2);
    }

    function test_FactoryHasNoPowerOverVaults() public {
        FortWalletVault v = _create(alice);
        vm.prank(address(factory));
        vm.expectRevert(FortWalletVault.NotOwner.selector);
        v.send(address(usdc), bob, 1);
    }

    function test_CodeHashMatchesThePublishedVault() public view {
        assertEq(factory.vaultCodeHash(), keccak256(type(FortWalletVault).creationCode));
        assertEq(factory.chunkList().length, 2);
    }

    function test_ChunksCannotBeCalled() public {
        (bool ok,) = factory.chunkList()[0].call(abi.encodeWithSignature("anything()"));
        assertTrue(ok, "a chunk starts with STOP: a call does nothing"); // and it holds no funds or rights
    }

    function test_BadSettingsRefused() public {
        vm.prank(alice);
        vm.expectRevert(FortWalletVault.BadConfig.selector);
        factory.createVault(Lim.two(g1, g2), 3, Lim.one(address(usdc)), Lim.one(1), Lim.one(1), 24 hours, paper); // threshold > guardians
        vm.prank(alice);
        vm.expectRevert(FortWalletVault.BadConfig.selector);
        factory.createVault(Lim.two(g1, g2), 1, Lim.one(address(usdc)), Lim.one(1), Lim.one(1), 24 hours, alice); // emergency key = owner
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {FortWalletVault} from "../src/FortWalletVault.sol";
import {MockToken} from "./MockToken.sol";
import {Lim} from "./Lim.sol";

/// The fuzzer plays a thief holding the owner key: random sends to random addresses, random amounts, random waits,
/// random attempts to run held transfers and to loosen the limits. Guardians never help.
contract ThiefHandler is Test {
    FortWalletVault public vault;
    MockToken public usdc;
    address public owner;
    uint256 public sentOut; // everything that left the vault
    uint64[] public instantAt;
    uint256[] public instantAmount;
    address[4] internal drops = [address(0xD1), address(0xD2), address(0xD3), address(0xD4)];

    constructor(FortWalletVault v, MockToken u, address o) {
        vault = v;
        usdc = u;
        owner = o;
    }

    function send(uint256 amount, uint8 who) external {
        amount = bound(amount, 1, 3000e6);
        address to = drops[who % 4];
        uint256 before = usdc.balanceOf(to);
        vm.prank(owner);
        try vault.send(address(usdc), to, amount) returns (uint256, bool instant) {
            if (instant) {
                instantAt.push(uint64(block.timestamp));
                instantAmount.push(amount);
            }
        } catch {}
        sentOut += usdc.balanceOf(to) - before;
    }

    function runHeld(uint256 id) external {
        uint256 n = vault.transferCount();
        if (n == 0) return;
        id = bound(id, 0, n - 1);
        uint256 before = _out();
        try vault.execute(id) {} catch {}
        sentOut += _out() - before;
    }

    function loosen(uint256 daily, uint256 hold) external {
        vm.prank(owner);
        try vault.proposeLimits(address(usdc), bound(daily, 0, 1e15), bound(hold, 0, 1e15)) {} catch {}
    }

    function wait(uint256 secs) external {
        skip(bound(secs, 1, 2 days));
    }

    function instantCount() external view returns (uint256) {
        return instantAt.length;
    }

    function _out() internal view returns (uint256 s) {
        for (uint256 i; i < 4; i++) s += usdc.balanceOf(drops[i]);
    }
}

contract InvariantsTest is StdInvariant, Test {
    FortWalletVault vault;
    MockToken usdc;
    ThiefHandler handler;
    address owner = makeAddr("owner");
    uint256 constant START = 1_000_000e6;
    uint256 constant DAILY = 1000e6;

    function setUp() public {
        usdc = new MockToken();
        vault = new FortWalletVault(owner, Lim.two(makeAddr("g1"), makeAddr("g2")), 1, Lim.one(address(usdc)), Lim.one(DAILY), Lim.one(500e6), 24 hours, makeAddr("paper"), address(0));
        usdc.mint(address(vault), START);
        handler = new ThiefHandler(vault, usdc, owner);
        targetContract(address(handler));
    }

    /// No money appears or disappears: what is in the vault plus what left equals what was put in.
    function invariant_conservation() public view {
        assertEq(usdc.balanceOf(address(vault)) + handler.sentOut(), START);
    }

    /// Instant sends never exceed the daily limit over any 24-hour window, whatever the thief tries
    /// (loosened limits only apply after 3 days, so this must hold while the original limits stand).
    function invariant_instantWithinDailyLimitPerWindow() public view {
        uint256 n = handler.instantCount();
        (uint256 daily,) = vault.limits(address(usdc));
        uint256 cap = daily > DAILY ? daily : DAILY;
        for (uint256 i; i < n; i++) {
            uint256 sum;
            uint64 t0 = handler.instantAt(i);
            for (uint256 j; j < n; j++) {
                uint64 t = handler.instantAt(j);
                if (t >= t0 && t < t0 + 1 days) sum += handler.instantAmount(j);
            }
            assertLe(sum, cap);
        }
    }
}

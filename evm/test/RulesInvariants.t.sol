// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortXPay} from "../src/FortXPay.sol";
import {FortRules} from "../src/FortRules.sol";
import {MockToken} from "./MockToken.sol";

/// Anything, in any order: people who set, change and stop rules, borrow the code or not, orders good and bad, time that passes.
contract RulesHandler is Test {
    FortXPay public pay;
    FortRules public hub;
    MockToken public usdc;
    uint256 constant ATT = 0xA77E57E4;
    uint256[3] keys = [uint256(0x111), 0x222, 0x333];
    address[3] public people;
    uint64 post = 1000;
    uint128 constant EACH = 20e6;
    uint128 constant DAILY = 60e6;
    mapping(address => uint256) public out; // what orders took from each person
    mapping(address => uint256) public own; // what they sent themselves
    uint256 public paid;
    uint256 public good;
    bool public wrong; // an order that had to be refused was paid
    mapping(uint64 => bool) used;
    uint256 public start;
    address public sink = address(0x51);

    constructor() {
        vm.warp(1_800_000_000);
        start = 1_800_000_000;
        pay = new FortXPay(address(this), vm.addr(ATT), address(this));
        hub = new FortRules(address(pay));
        usdc = new MockToken();
        address[] memory t = new address[](1);
        t[0] = address(usdc);
        FortXPay.Cap[] memory c = new FortXPay.Cap[](1);
        c[0] = FortXPay.Cap({on: true, least: 1, each: 50e6, instant: 50e6, daily: 100e6});
        pay.setCaps(t, c);
        for (uint256 i; i < 3; i++) {
            people[i] = vm.addr(keys[i]);
            usdc.mint(people[i], 1_000_000e6);
        }
    }

    function _limit() internal view returns (FortRules.Limit memory) {
        return FortRules.Limit(address(usdc), EACH, DAILY);
    }

    function _root() internal view returns (bytes32) {
        FortRules.Limit memory l = _limit();
        return keccak256(bytes.concat(keccak256(abi.encode(l.token, l.each, l.daily)))); // a list of one line
    }

    function wait_(uint32 s) external {
        vm.warp(vm.getBlockTimestamp() + bound(s, 1, 10 hours));
    }

    function rule(uint8 who, uint32 life) external {
        vm.prank(people[who % 3]);
        hub.set(uint64(who % 3) + 1, uint64(vm.getBlockTimestamp() + bound(life, 1, 20 days)), _root());
    }

    function stop(uint8 who) external {
        if (who % 7 != 0) return;
        vm.prank(people[who % 3]);
        hub.stop();
    }

    function borrow(uint8 who, bool yes) external {
        vm.etch(people[who % 3], yes || who % 5 != 0 ? abi.encodePacked(hex"ef0100", address(hub)) : bytes(""));
    }

    function pauseOrNot(uint8 n) external {
        if (n % 10 == 0) pay.pause();
        else pay.unpause();
    }

    function own_(uint8 who, uint256 amount) external {
        address p = people[who % 3];
        amount = bound(amount, 0, 5e6);
        vm.prank(p, p);
        usdc.transfer(address(0x99), amount);
        own[p] += amount;
    }

    function order(uint8 who, uint256 amount, uint8 bad, bool noWallet) external {
        address p = people[who % 3];
        amount = bound(amount, 0, 23e6);
        FortRules.Order memory o =
            FortRules.Order(p, uint64(who % 3) + 1, noWallet ? address(0) : sink, 77, address(usdc), amount, ++post, vm.getBlockTimestamp() + 5 minutes);
        FortRules.Limit memory l = _limit();
        if (bad % 16 == 1) o.post = 1001; // a post already used
        if (bad % 16 == 2) o.fromX += 1; // the post of someone else
        if (bad % 16 == 3) l.each = 50e6; // a limit that was never signed
        bytes32 what = keccak256(
            abi.encode(
                keccak256("Pay(address from,uint64 fromX,address to,uint64 toX,address token,uint256 amount,uint64 post,uint256 deadline)"),
                o.from, o.fromX, o.to, o.toX, o.token, o.amount, o.post, o.deadline
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(bad % 16 == 4 ? 0xBAD : ATT, keccak256(abi.encodePacked("\x19\x01", hub.domainSeparator(), what)));
        if (bad % 16 == 5) o.amount += 1; // changed after the signature
        try hub.pay(o, l, new bytes32[](0), abi.encodePacked(r, s, v)) {
            if (used[o.post] || o.amount > EACH || o.amount == 0 || (bad % 16 >= 2 && bad % 16 <= 5) || p.codehash != keccak256(abi.encodePacked(hex"ef0100", address(hub))) || pay.paused()) wrong = true;
            used[o.post] = true;
            out[p] += o.amount;
            paid += o.amount;
            good += 1;
        } catch {}
    }
}

contract RulesInvariants is Test {
    RulesHandler h;

    function setUp() public {
        h = new RulesHandler();
        targetContract(address(h));
    }

    /// forge-config: default.invariant.runs = 48
    /// forge-config: default.invariant.depth = 250
    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_onlyWhatTheRulesAllow() public view {
        uint256 passed = vm.getBlockTimestamp() - h.start();
        for (uint256 i; i < 3; i++) {
            address p = h.people(i);
            assertEq(h.usdc().balanceOf(p), 1_000_000e6 - h.out(p) - h.own(p), "a wallet loses only what orders and its own key took");
            assertLe(h.out(p), 60e6 + (60e6 * passed) / 1 days + 200, "limits of each person");
        }
        assertLe(h.paid(), 100e6 + (100e6 * passed) / 1 days + 400, "budget of everybody");
        assertEq(h.usdc().balanceOf(h.sink()) + h.usdc().balanceOf(address(h.pay())), h.paid(), "everything arrived");
        assertEq(h.usdc().balanceOf(address(h.hub())) + address(h.hub()).balance, 0);
        assertFalse(h.wrong(), "a bad order was paid");
    }

    function afterInvariant() public {
        emit log_named_uint("orders paid", h.good());
    }
}

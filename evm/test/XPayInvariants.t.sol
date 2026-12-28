// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {XPayBase} from "./XPayBase.sol";
import {FortXPay} from "../src/FortXPay.sol";
import {MockToken} from "./MockToken.sol";

/// Plays thousands of random actions in a random order: senders, recipients, automatic payments, a thief who tries
/// everything without a statement of the attester, pauses and changes of attester.
contract XPayHandler is XPayBase {
    address[4] people;
    uint64[4] xs = [uint64(1001), 1002, 1003, 1004];
    uint256 key = ATT; // the attester's key of the moment
    uint256 nextKey;
    uint256 public ok; // actions that went through, so that the test cannot pass by doing nothing
    mapping(uint64 => uint256) public paidByPost; // how many times each post paid
    uint256 public thiefTries;
    mapping(address => mapping(address => uint256)) dayUsed;
    mapping(address => mapping(address => uint256)) daySince;
    bool public overLimit;

    function setUp() public override {}

    function start() external {
        super.setUp();
        for (uint256 i; i < 4; i++) {
            people[i] = address(uint160(0xA110 + i));
            usdc.mint(people[i], 5_000e6);
            vm.deal(people[i], 5 ether);
            vm.prank(people[i]);
            usdc.approve(address(pay), type(uint256).max);
        }
    }

    function contracts() external view returns (FortXPay, MockToken, address[4] memory, address) {
        return (pay, usdc, people, thief);
    }

    function _tok(uint256 s) internal view returns (address) { return s % 2 == 0 ? address(usdc) : COIN; }
    function _amt(address t, uint256 a) internal pure returns (uint256) { return t == COIN ? bound(a, 0.0001 ether, 0.12 ether) : bound(a, 50_000, 230e6); }
    function _sig(bytes32 h) internal view returns (bytes memory) { return _sign(key, _domain(block.chainid, address(pay)), h); }

    function deposit(uint256 who, uint256 to, uint256 t, uint256 a) external {
        address token = _tok(t);
        a = _amt(token, a);
        vm.prank(people[who % 4]);
        try pay.deposit{value: token == COIN ? a : 0}(xs[to % 4], token, a, 1) { ok++; } catch {}
    }

    function claim(uint256 id, uint256 id2, uint256 to, uint256 life) external {
        uint256 n = pay.count();
        if (n == 0) return;
        uint256[] memory ids = new uint256[](3);
        (ids[0], ids[1], ids[2]) = (id % n + 1, id2 % n + 1, id % n + 1); // the same one twice
        uint256 who = pay.depositOf(ids[0]).xId - 1001;
        address wallet = people[to % 7 == 0 ? (who + 1) % 4 : who]; // sometimes linked to another wallet
        uint256 dl = block.timestamp + bound(life, 0, 1 hours);
        try pay.claim(ids, xs[who], wallet, dl, _sig(_claimHash(xs[who], wallet, dl))) { ok++; } catch {}
    }

    function finish(uint256 id) external {
        uint256 n = pay.count();
        if (n == 0) return;
        try pay.finish(id % n + 1) { ok++; } catch {}
    }

    function takeBack(uint256 id) external {
        uint256 n = pay.count();
        if (n == 0) return;
        id = id % n + 1;
        vm.prank(pay.depositOf(id).sender);
        try pay.takeBack(id) { ok++; } catch {}
    }

    function setAuto(uint256 who, uint256 t, uint256 each, uint256 daily, uint256 life, uint256 put) external {
        address token = _tok(t);
        each = _amt(token, each);
        daily = bound(daily, each, each * 5);
        put = token == COIN ? bound(put, 0, 0.3 ether) : 0;
        who %= 4;
        vm.prank(people[who]);
        try pay.setAuto{value: put}(token, xs[who], uint128(each), uint128(daily), uint64(block.timestamp + bound(life, 1, 40 days))) {
            ok++;
            dayUsed[people[who]][token] = 0;
            daySince[people[who]][token] = block.timestamp;
        } catch {}
    }

    function pocket(uint256 who, uint256 a, bool put) external {
        vm.prank(people[who % 4]);
        if (put) { try pay.fill{value: bound(a, 0, 0.2 ether)}() { ok++; } catch {} }
        else { try pay.takeOut(bound(a, 0, 0.2 ether)) { ok++; } catch {} }
    }

    function stopAuto(uint256 who, bool both) external {
        address[] memory l = new address[](both ? 2 : 1);
        l[0] = COIN;
        if (both) l[1] = address(usdc);
        vm.prank(people[who % 4]);
        pay.stopAuto(l);
        ok++;
    }

    function order(uint256 who, uint256 to, uint256 t, uint256 a, uint256 p, bool linked) external {
        address token = _tok(t);
        who %= 4;
        to %= 4;
        FortXPay.Order memory o = FortXPay.Order({
            from: people[who], fromX: xs[who], to: linked ? people[to] : address(0), toX: xs[to], token: token,
            amount: _amt(token, a) / 3, post: uint64(p % 60 + 1), deadline: block.timestamp + 20 minutes
        });
        try pay.pay(o, _sig(_orderHash(o))) {
            ok++;
            paidByPost[o.post]++;
            if (block.timestamp >= daySince[o.from][token] + 1 days) (daySince[o.from][token], dayUsed[o.from][token]) = (block.timestamp, 0);
            dayUsed[o.from][token] += o.amount;
            (uint128 each, uint128 daily,,,,) = pay.autos(o.from, token);
            if (o.amount > each || dayUsed[o.from][token] > daily) overLimit = true;
        } catch {}
    }

    /// Everything someone without rights can try, on any deposit and any person.
    function attack(uint256 id, uint256 who, uint256 t, uint256 a, bytes32 r, bytes32 s) external {
        thiefTries++;
        uint256 n = pay.count();
        address victim = people[who % 4];
        address token = _tok(t);
        uint256 dl = block.timestamp + 20 minutes;
        vm.startPrank(thief);
        if (n > 0) {
            id = id % n + 1;
            try pay.takeBack(id) {} catch {}
            try pay.finish(id) {} catch {}
            uint64 x = pay.depositOf(id).xId;
            try pay.claim(_one(id), x, thief, dl, abi.encodePacked(r, s, uint8(27))) {} catch {}
            try pay.claim(_one(id), x, thief, dl, _sign(0xBAD, _domain(block.chainid, address(pay)), _claimHash(x, thief, dl))) {} catch {}
            // a true statement for someone else, used for himself
            try pay.claim(_one(id), x, thief, dl, _sig(_claimHash(x, victim, dl))) {} catch {}
        }
        FortXPay.Order memory o = FortXPay.Order(victim, xs[who % 4], thief, 6666, token, _amt(token, a) / 5, uint64(a % 1000 + 100), dl);
        try pay.pay(o, _sign(0xBAD, _domain(block.chainid, address(pay)), _orderHash(o))) {} catch {}
        try pay.takeOut(1) {} catch {}
        try pay.pause() {} catch {}
        try pay.unpause() {} catch {}
        try pay.proposeAttester(thief) {} catch {}
        try pay.acceptAttester() {} catch {}
        try pay.acceptOwner() {} catch {}
        vm.stopPrank();
    }

    function admin(uint256 what, uint256 k) external {
        what %= 24;
        vm.startPrank(owner);
        if (what == 0) pay.pause();
        else if (what < 6) pay.unpause();
        else if (what == 6) pay.dropAttester();
        else if (what < 12 && pay.nextAttester() == address(0)) {
            nextKey = uint256(keccak256(abi.encode("attester", k))) >> 8 | 1; // never the thief's own key
            pay.proposeAttester(vm.addr(nextKey));
        } else if (what < 20) {
            try pay.acceptAttester() { key = nextKey; } catch {}
        }
        vm.stopPrank();
    }

    function time(uint256 t) external {
        skip(bound(t, 1 minutes, t % 9 == 0 ? 20 days : 13 hours));
    }
}

contract XPayInvariants is XPayBase {
    XPayHandler h;
    address[4] people;
    address robber;
    uint256 usdcStart;
    uint256 coinStart;

    function setUp() public override {
        h = new XPayHandler();
        h.start();
        (pay, usdc, people, robber) = h.contracts();
        usdcStart = _all(address(usdc));
        coinStart = _all(COIN);
        targetContract(address(h));
        bytes4[] memory s = new bytes4[](11);
        (s[0], s[1], s[2], s[3], s[4], s[5]) = (h.deposit.selector, h.claim.selector, h.finish.selector, h.takeBack.selector, h.setAuto.selector, h.pocket.selector);
        (s[6], s[7], s[8], s[9], s[10]) = (h.stopAuto.selector, h.order.selector, h.attack.selector, h.admin.selector, h.time.selector);
        targetSelector(FuzzSelector({addr: address(h), selectors: s}));
    }

    function _bal(address token, address a) internal view returns (uint256) {
        return token == COIN ? a.balance : usdc.balanceOf(a);
    }

    function _all(address token) internal view returns (uint256 n) {
        n = _bal(token, address(pay)) + _bal(token, robber);
        for (uint256 i; i < 4; i++) n += _bal(token, people[i]);
    }

    /// The contract holds exactly what waits for people and what is in the pockets: not one unit less, not one more.
    /// forge-config: default.invariant.runs = 60
    /// forge-config: default.invariant.depth = 200
    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_theContractHoldsExactlyWhatItOwes() public view {
        uint256 owedUsdc;
        uint256 owedCoin;
        for (uint256 id = 1; id <= pay.count(); id++) {
            FortXPay.Deposit memory d = pay.depositOf(id);
            if (d.state == 1 || d.state == 2) {
                if (d.token == COIN) owedCoin += d.amount;
                else owedUsdc += d.amount;
            }
        }
        for (uint256 i; i < 4; i++) owedCoin += pay.pocket(people[i]);
        assertEq(usdc.balanceOf(address(pay)), owedUsdc, "tokens");
        assertEq(address(pay).balance, owedCoin, "coin");
        assertEq(_all(address(usdc)), usdcStart, "tokens appeared or disappeared");
        assertEq(_all(COIN), coinStart, "coin appeared or disappeared");
        assertEq(usdc.balanceOf(robber) + robber.balance, 0, "the thief has something");
        assertFalse(h.overLimit(), "a limit was passed");
        for (uint64 p = 1; p <= 60; p++) assertLe(h.paidByPost(p), 1, "a post paid twice");
        assertEq(pay.owner(), owner);
    }

    function afterInvariant() public view {
        assertGt(h.ok(), 0);
    }
}

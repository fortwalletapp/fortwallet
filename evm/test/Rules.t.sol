// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {XPayBase} from "./XPayBase.sol";
import {FortXPay} from "../src/FortXPay.sol";
import {FortRules, ICoin} from "../src/FortRules.sol";
import {MockToken} from "./MockToken.sol";

/// Helpers for the tests of FortRules: a list of limits, its Merkle root and proofs, and signed orders.
abstract contract RulesBase is XPayBase {
    FortRules hub;
    MockToken stock;
    uint256 bobKey;
    FortRules.Limit[] list;
    bytes32 constant PAY = keccak256("Pay(address from,uint64 fromX,address to,uint64 toX,address token,uint256 amount,uint64 post,uint256 deadline)");

    function setUp() public virtual override {
        super.setUp();
        (, bobKey) = makeAddrAndKey("bob");
        hub = new FortRules(address(pay));
        stock = new MockToken();
        _caps(address(stock), 1000, 2e6, 0.5e6, 5e6);
        stock.mint(bob, 1_000e6);
        vm.prank(bob);
        usdc.approve(address(pay), 0);
        list.push(FortRules.Limit(COIN, 0.05 ether, 0.1 ether));
        list.push(FortRules.Limit(address(usdc), 20e6, 100e6));
        list.push(FortRules.Limit(address(stock), 1e6, 2e6));
        _join(bobKey);
        vm.prank(bob);
        hub.set(BOB_X, uint64(block.timestamp + 30 days), _root(list));
    }

    /// what the one signature on each network does: the address borrows the code
    function _join(uint256 key) internal {
        vm.etch(vm.addr(key), abi.encodePacked(hex"ef0100", address(hub)));
    }

    function _leaf(FortRules.Limit memory l) internal pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(l.token, l.each, l.daily))));
    }

    function _pair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(bytes.concat(a, b)) : keccak256(bytes.concat(b, a));
    }

    function _level(FortRules.Limit[] memory l) internal pure returns (bytes32[] memory h) {
        h = new bytes32[](l.length);
        for (uint256 i; i < l.length; i++) h[i] = _leaf(l[i]);
    }

    function _up(bytes32[] memory h) internal pure returns (bytes32[] memory n) {
        n = new bytes32[]((h.length + 1) / 2);
        for (uint256 i; i < n.length; i++) n[i] = 2 * i + 1 < h.length ? _pair(h[2 * i], h[2 * i + 1]) : h[2 * i]; // an odd one goes up alone
    }

    function _root(FortRules.Limit[] memory l) internal pure returns (bytes32) {
        bytes32[] memory h = _level(l);
        while (h.length > 1) h = _up(h);
        return h[0];
    }

    function _proof(FortRules.Limit[] memory l, uint256 i) internal pure returns (bytes32[] memory p) {
        bytes32[] memory h = _level(l);
        bytes32[] memory full = new bytes32[](16);
        uint256 n;
        while (h.length > 1) {
            uint256 o = i ^ 1;
            if (o < h.length) full[n++] = h[o];
            h = _up(h);
            i /= 2;
        }
        p = new bytes32[](n);
        for (uint256 k; k < n; k++) p[k] = full[k];
    }

    function _rulesDomain(uint256 chain, address place) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("FortRules"),
                keccak256("1"),
                chain,
                place
            )
        );
    }

    function _o(address token, address to, uint256 amount) internal returns (FortRules.Order memory) {
        return FortRules.Order(bob, BOB_X, to, ALICE_X, token, amount, ++post, block.timestamp + 5 minutes);
    }

    function _h(FortRules.Order memory o) internal pure returns (bytes32) {
        return keccak256(abi.encode(PAY, o.from, o.fromX, o.to, o.toX, o.token, o.amount, o.post, o.deadline));
    }

    function _s(FortRules.Order memory o) internal view returns (bytes memory) {
        return _sign(ATT, _rulesDomain(block.chainid, address(hub)), _h(o));
    }

    function _line(address token) internal view returns (uint256 i) {
        while (list[i].token != token) i++;
    }

    function _go(FortRules.Order memory o) internal {
        uint256 i = _line(o.token);
        bytes memory s = _s(o);
        vm.prank(relayer);
        hub.pay(o, list[i], _proof(list, i), s);
    }

    function _no(FortRules.Order memory o, bytes4 why) internal {
        uint256 i = _line(o.token);
        bytes memory s = _s(o);
        bytes32[] memory p = _proof(list, i);
        vm.expectRevert(why);
        vm.prank(relayer);
        hub.pay(o, list[i], p, s);
    }
}

contract Pretender {
    /// says yes to everything, moves nothing
    function move(address, uint64, address, uint256, uint64) external {}
}

contract Refuser {
    receive() external payable {
        revert("no thanks");
    }
}

contract Greedy {
    FortRules hub;
    bytes next;
    uint256 public got;
    bool public again;

    constructor(FortRules h) {
        hub = h;
    }

    function arm(bytes calldata call_) external {
        next = call_;
    }

    receive() external payable {
        got += 1;
        if (next.length > 0) {
            bytes memory c = next;
            delete next;
            (again,) = address(hub).call(c);
        }
    }
}

contract SaysFalse {
    mapping(address => uint256) public balanceOf;

    function transfer(address, uint256) external pure returns (bool) {
        return false;
    }
}

/// Tokens that want 0 before a new permission, like USDT on Ethereum, and that answer nothing.
contract OldToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address a, uint256 n) external {
        balanceOf[a] += n;
    }

    function approve(address s, uint256 n) external {
        require(n == 0 || allowance[msg.sender][s] == 0, "0 first");
        allowance[msg.sender][s] = n;
    }

    function transfer(address to, uint256 n) external {
        balanceOf[msg.sender] -= n;
        balanceOf[to] += n;
    }

    function transferFrom(address f, address to, uint256 n) external {
        allowance[f][msg.sender] -= n;
        balanceOf[f] -= n;
        balanceOf[to] += n;
    }
}

/// The rules inside a person's own address: what they allow, and everything they must refuse.
contract RulesTest is RulesBase {
    event Paid(address indexed from, address indexed to, uint64 indexed post, uint64 fromX, uint64 toX, address token, uint256 amount);

    // ---- what it is for ----
    function test_coinStraightFromTheWallet() public {
        uint256 had = bob.balance;
        FortRules.Order memory o = _o(COIN, alice, 0.03 ether);
        vm.expectEmit(address(hub));
        emit Paid(bob, alice, o.post, BOB_X, ALICE_X, COIN, 0.03 ether);
        _go(o);
        assertEq(alice.balance, 0.03 ether);
        assertEq(had - bob.balance, 0.03 ether);
        assertEq(address(hub).balance + address(pay).balance, 0, "nothing set aside, nothing left behind");
    }

    function test_tokenStraightFromTheWalletWithoutAnyPermission() public {
        assertEq(usdc.allowance(bob, address(hub)) + usdc.allowance(bob, address(pay)), 0);
        _go(_o(address(usdc), alice, 20e6));
        assertEq(usdc.balanceOf(alice), 20e6);
        _go(_o(address(stock), alice, 1e6));
        assertEq(stock.balanceOf(alice), 1e6);
        assertEq(usdc.allowance(bob, address(hub)) + usdc.allowance(bob, address(pay)), 0);
    }

    function test_someoneWithoutAWallet_theMoneyWaitsAndItsSenderIsThePerson() public {
        _go(_o(address(usdc), address(0), 15e6));
        _go(_o(COIN, address(0), 0.02 ether));
        FortXPay.Deposit memory a = pay.depositOf(1);
        FortXPay.Deposit memory b = pay.depositOf(2);
        assertEq(a.sender, bob);
        assertEq(b.sender, bob);
        assertEq(a.xId, ALICE_X);
        assertEq(usdc.balanceOf(address(pay)), 15e6);
        assertEq(address(pay).balance, 0.02 ether);
        assertEq(usdc.allowance(bob, address(pay)), 0, "no permission stays behind");
        uint256 had = bob.balance;
        vm.startPrank(bob);
        pay.takeBack(1);
        pay.takeBack(2);
        vm.stopPrank();
        assertEq(bob.balance, had + 0.02 ether, "it comes back to an address that borrows code");
        _claimWorks();
    }

    function _claimWorks() internal {
        _go(_o(address(usdc), address(0), 15e6));
        _claim(3, ALICE_X, alice);
        assertEq(usdc.balanceOf(alice), 15e6);
    }

    function test_aPermissionGivenForTheOtherMethodIsUsedNotReplaced() public {
        vm.prank(bob);
        usdc.approve(address(pay), 500e6);
        _go(_o(address(usdc), address(0), 15e6));
        assertEq(usdc.allowance(bob, address(pay)), 485e6);
    }

    function test_oldTokensThatWantZeroFirst() public {
        OldToken t = new OldToken();
        t.mint(bob, 100e6);
        _caps(address(t), 1, 50e6, 50e6, 50e6);
        list.push(FortRules.Limit(address(t), 20e6, 40e6));
        vm.startPrank(bob);
        hub.set(BOB_X, uint64(block.timestamp + 1 days), _root(list));
        t.approve(address(pay), 1e6);
        vm.stopPrank();
        _go(_o(address(t), address(0), 10e6));
        assertEq(t.balanceOf(address(pay)), 10e6);
        assertEq(t.allowance(bob, address(pay)), 0);
        _go(_o(address(t), alice, 5e6));
        assertEq(t.balanceOf(alice), 5e6);
    }

    function test_theAddressStillAnswersToItsOwnKey() public {
        vm.startPrank(bob, bob);
        usdc.transfer(thief, 1e6);
        (bool ok,) = thief.call{value: 1 ether}("");
        assertTrue(ok);
        hub.stop();
        vm.stopPrank();
        assertEq(usdc.balanceOf(thief), 1e6);
        assertEq(thief.balance, 1 ether);
    }

    // ---- limits ----
    function test_neverMoreThanTheLimitOfOnePayment() public {
        _no(_o(address(usdc), alice, 20e6 + 1), FortRules.OverLimit.selector);
        _no(_o(COIN, alice, 0.05 ether + 1), FortRules.OverLimit.selector);
        _no(_o(COIN, alice, 0), FortRules.OverLimit.selector);
    }

    function test_neverMoreThanTheLimitOfTheDay_andItComesBackSlowly() public {
        for (uint256 i; i < 5; i++) _go(_o(address(usdc), alice, 20e6));
        _no(_o(address(usdc), alice, 1e6), FortRules.OverLimit.selector);
        _go(_o(address(stock), alice, 1e6)); // each token has its own
        FortRules.Limit[] memory one = new FortRules.Limit[](1);
        one[0] = list[1];
        assertEq(hub.left(bob, one)[0], 0);
        vm.warp(vm.getBlockTimestamp() + 6 hours);
        assertEq(hub.left(bob, one)[0], 25e6, "a quarter of the day, a quarter of the limit");
        _go(_o(address(usdc), alice, 20e6));
        _no(_o(address(usdc), alice, 6e6), FortRules.OverLimit.selector);
        vm.warp(block.timestamp + 2 days);
        assertEq(hub.left(bob, one)[0], 100e6);
    }

    function test_aNewRuleDoesNotForgetTheDay() public {
        for (uint256 i; i < 5; i++) _go(_o(address(usdc), alice, 20e6));
        vm.startPrank(bob);
        hub.stop();
        hub.set(BOB_X, uint64(block.timestamp + 1 days), _root(list));
        vm.stopPrank();
        _no(_o(address(usdc), alice, 1e6), FortRules.OverLimit.selector);
    }

    function test_capsOfTheContractHoldToo() public {
        list[1].each = 1000e6;
        list[1].daily = 5000e6;
        vm.prank(bob);
        hub.set(BOB_X, uint64(block.timestamp + 1 days), _root(list));
        _no(_o(address(usdc), alice, 200e6 + 1), FortRules.OverLimit.selector);
        _go(_o(address(usdc), alice, 200e6));
    }

    function test_oneBudgetForEverybody() public {
        list[1].each = 200e6;
        list[1].daily = 5000e6;
        vm.prank(bob);
        hub.set(BOB_X, uint64(block.timestamp + 1 days), _root(list));
        assertEq(hub.budgetLeft(address(usdc)), 500e6);
        _go(_o(address(usdc), alice, 200e6));
        _go(_o(address(usdc), alice, 200e6));
        assertEq(hub.budgetLeft(address(usdc)), 100e6);
        _no(_o(address(usdc), alice, 101e6), FortRules.Busy.selector);
        _go(_o(address(usdc), alice, 100e6));
        vm.warp(block.timestamp + 12 hours);
        assertEq(hub.budgetLeft(address(usdc)), 250e6);
    }

    // ---- the list ----
    function test_onlyWhatIsInTheList() public {
        MockToken other = new MockToken();
        other.mint(bob, 100e6);
        _caps(address(other), 1, 200e6, 50e6, 500e6);
        FortRules.Order memory o = _o(address(other), alice, 1e6);
        FortRules.Limit memory l = FortRules.Limit(address(other), 10e6, 10e6);
        bytes memory s = _s(o);
        bytes32[] memory p = _proof(list, 1);
        vm.expectRevert(FortRules.NotInRule.selector);
        hub.pay(o, l, p, s);
        vm.expectRevert(FortRules.NotInRule.selector);
        hub.pay(o, l, new bytes32[](0), s);
        // another line of the list, for this token
        FortRules.Limit memory lent = list[1];
        vm.expectRevert(FortRules.NotInRule.selector);
        hub.pay(o, lent, p, s);
    }

    function test_nobodyRaisesALimit() public {
        FortRules.Order memory o = _o(address(usdc), alice, 50e6);
        bytes memory s = _s(o);
        bytes32[] memory p = _proof(list, 1);
        FortRules.Limit memory l = FortRules.Limit(address(usdc), 50e6, 100e6);
        vm.expectRevert(FortRules.NotInRule.selector);
        hub.pay(o, l, p, s);
        // the owner of FortXPay raises the caps of everything: the person's limits do not move
        _caps(address(usdc), 1, type(uint128).max / 2, 1, type(uint128).max);
        _no(_o(address(usdc), alice, 21e6), FortRules.OverLimit.selector);
    }

    function test_aNodeOfTheTreeIsNotALine() public {
        // the two halves of an inner node, given as if they were a line (token, each, daily)
        bytes32[] memory h = _level(list);
        (bytes32 a, bytes32 b) = h[0] < h[1] ? (h[0], h[1]) : (h[1], h[0]);
        FortRules.Limit memory l = FortRules.Limit(address(uint160(uint256(a))), uint128(uint256(b) >> 128), uint128(uint256(b)));
        FortRules.Order memory o = _o(l.token, alice, 1);
        bytes32[] memory p = new bytes32[](1);
        p[0] = h[2];
        bytes memory s = _s(o);
        vm.expectRevert(FortRules.NotInRule.selector);
        hub.pay(o, l, p, s);
    }

    function testFuzz_everyLineOfAnyListHasItsProof(uint8 n, uint256 seed) public {
        uint256 size = bound(n, 1, 40);
        FortRules.Limit[] memory l = new FortRules.Limit[](size);
        for (uint256 i; i < size; i++) l[i] = FortRules.Limit(address(uint160(uint256(keccak256(abi.encode(seed, i))))), uint128(1e6 + i), uint128(2e6 + i));
        uint256 k = seed % size;
        l[k].token = address(usdc);
        vm.prank(bob);
        hub.set(BOB_X, uint64(block.timestamp + 1 days), _root(l));
        FortRules.Order memory o = _o(address(usdc), alice, 1e6);
        hub.pay(o, l[k], _proof(l, k), _s(o));
        assertEq(usdc.balanceOf(alice), 1e6);
    }

    // ---- the rule ----
    function test_onlyThePersonMakesTheirRule() public {
        vm.startPrank(thief);
        hub.set(666, uint64(block.timestamp + 1 days), _root(list)); // for the thief's own address
        vm.expectRevert(FortRules.NotHere.selector);
        FortRules(payable(bob)).set(666, uint64(block.timestamp + 1 days), _root(list));
        vm.expectRevert(FortRules.NotHere.selector);
        FortRules(payable(bob)).stop();
        vm.stopPrank();
        (uint64 x,,) = hub.rules(bob);
        assertEq(x, BOB_X);
        FortRules.Order memory o = _o(COIN, alice, 0.01 ether);
        o.fromX = 666;
        _no(o, FortRules.RuleOff.selector);
    }

    function test_aRuleEnds_andStops() public {
        vm.warp(block.timestamp + 30 days);
        _go(_o(COIN, alice, 0.01 ether));
        vm.warp(block.timestamp + 1);
        _no(_o(COIN, alice, 0.01 ether), FortRules.RuleOff.selector);
        vm.prank(bob);
        hub.set(BOB_X, uint64(block.timestamp + 1 days), _root(list));
        _go(_o(COIN, alice, 0.01 ether));
        vm.prank(bob);
        hub.stop();
        _no(_o(COIN, alice, 0.01 ether), FortRules.RuleOff.selector);
        FortRules.Order memory o = _o(COIN, alice, 0.01 ether);
        o.fromX = 0;
        _no(o, FortRules.RuleOff.selector);
    }

    function test_badRulesAreRefused() public {
        bytes32 r = _root(list);
        vm.startPrank(bob);
        vm.expectRevert(FortRules.BadRule.selector);
        hub.set(0, uint64(block.timestamp + 1), r);
        vm.expectRevert(FortRules.BadRule.selector);
        hub.set(BOB_X, uint64(block.timestamp + 1), 0);
        vm.expectRevert(FortRules.BadRule.selector);
        hub.set(BOB_X, uint64(block.timestamp), r);
        vm.expectRevert(FortRules.BadRule.selector);
        hub.set(BOB_X, uint64(block.timestamp + 366 days + 1), r);
        hub.set(BOB_X, uint64(block.timestamp + 366 days), r);
        vm.stopPrank();
    }

    function test_stoppingAlwaysWorks() public {
        vm.prank(guard);
        pay.pause();
        vm.prank(bob);
        hub.stop();
        (uint64 x, uint64 until, bytes32 root) = hub.rules(bob);
        assertEq(uint256(x) + until + uint256(root), 0);
    }

    // ---- the address must run this very code ----
    function test_noCode_orAnotherCode_nothingMovesAndThePostIsNotUsed() public {
        FortRules.Order memory o = _o(address(usdc), alice, 5e6);
        vm.etch(bob, "");
        _no(o, FortRules.NotObeying.selector);
        vm.etch(bob, abi.encodePacked(hex"ef0100", address(new Pretender())));
        _no(o, FortRules.NotObeying.selector);
        vm.etch(bob, address(new Pretender()).code);
        _no(o, FortRules.NotObeying.selector);
        FortRules other = new FortRules(address(pay));
        vm.etch(bob, abi.encodePacked(hex"ef0100", address(other)));
        _no(o, FortRules.NotObeying.selector);
        assertFalse(hub.postDone(o.post));
        _join(bobKey);
        assertTrue(hub.obeys(bob));
        _go(o);
    }

    function test_onlyTheContractMakesAnAddressPay() public {
        address[4] memory who = [thief, relayer, owner, bob];
        for (uint256 i; i < who.length; i++) {
            vm.prank(who[i]);
            vm.expectRevert(FortRules.NotAllowed.selector);
            FortRules(payable(bob)).move(thief, 1, COIN, 1 ether, 1);
        }
        vm.prank(address(hub));
        vm.expectRevert(FortRules.NotAllowed.selector);
        hub.move(thief, 1, COIN, 0, 1);
    }

    function test_theContractsFunctionsMeanNothingInsideAnAddress() public {
        FortRules b = FortRules(payable(bob));
        FortRules.Order memory o = _o(COIN, alice, 0.01 ether);
        bytes memory s = _s(o);
        bytes32[] memory p = _proof(list, 0);
        vm.expectRevert(FortRules.NotHere.selector);
        b.pay(o, list[0], p, s);
        vm.expectRevert(FortRules.NotHere.selector);
        b.budgetLeft(COIN);
        vm.expectRevert(FortRules.NotHere.selector);
        b.left(bob, list);
        assertEq(b.HUB(), address(hub));
    }

    function test_nothingIsWrittenInTheAddress() public {
        vm.record();
        _go(_o(address(usdc), address(0), 5e6));
        _go(_o(COIN, alice, 0.01 ether));
        (, bytes32[] memory writes) = vm.accesses(bob);
        assertEq(writes.length, 0);
    }

    // ---- the statement of the attester ----
    function test_onlyTheAttester_onlyThisOrder_onlyHere() public {
        FortRules.Order memory o = _o(address(usdc), alice, 5e6);
        bytes32[] memory p = _proof(list, 1);
        bytes32 h = _h(o);
        bytes[6] memory bad = [
            _sign(0xBAD, _rulesDomain(block.chainid, address(hub)), h),
            _sign(ATT, _rulesDomain(1, address(hub)), h),
            _sign(ATT, _rulesDomain(block.chainid, address(pay)), h),
            _sign(ATT, _domain(block.chainid, address(pay)), h),
            bytes(""),
            new bytes(65)
        ];
        for (uint256 i; i < bad.length; i++) {
            vm.expectRevert(FortRules.BadSignature.selector);
            hub.pay(o, list[1], p, bad[i]);
        }
        bytes memory good = _s(o);
        FortRules.Order memory x = o;
        x.to = thief;
        vm.expectRevert(FortRules.BadSignature.selector);
        hub.pay(x, list[1], p, good);
        x.to = alice;
        x.amount += 1;
        vm.expectRevert(FortRules.BadSignature.selector);
        hub.pay(x, list[1], p, good);
    }

    function test_aStatementDies_andHasOneFormOnly() public {
        FortRules.Order memory o = _o(address(usdc), alice, 5e6);
        bytes memory s = _s(o);
        bytes32[] memory p = _proof(list, 1);
        vm.warp(o.deadline + 1);
        vm.expectRevert(FortRules.BadSignature.selector);
        hub.pay(o, list[1], p, s);
        o.deadline = block.timestamp + 1 hours + 1;
        s = _s(o);
        vm.expectRevert(FortRules.BadSignature.selector);
        hub.pay(o, list[1], p, s);
        o.deadline = block.timestamp + 1 hours;
        s = _s(o);
        bytes memory twin = _twin(s);
        vm.expectRevert(FortRules.BadSignature.selector);
        hub.pay(o, list[1], p, twin);
        hub.pay(o, list[1], p, s);
    }

    function _twin(bytes memory s) internal pure returns (bytes memory) {
        (bytes32 r, bytes32 a, uint8 v) = (_word(s, 0), _word(s, 32), uint8(s[64]));
        return abi.encodePacked(r, bytes32(0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141 - uint256(a)), v == 27 ? uint8(28) : uint8(27));
    }

    function _word(bytes memory s, uint256 i) internal pure returns (bytes32 w) {
        assembly {
            w := mload(add(add(s, 32), i))
        }
    }

    function test_onePaymentPerPost_hereAndInFortXPay() public {
        FortRules.Order memory o = _o(address(usdc), alice, 5e6);
        _go(o);
        _no(o, FortRules.PostDone.selector);
        o.amount = 1e6;
        _no(o, FortRules.PostDone.selector);
        o.post = 0;
        _no(o, FortRules.PostDone.selector);
        // a post that FortXPay paid already (the other method)
        vm.startPrank(bob);
        usdc.approve(address(pay), 100e6);
        pay.setAuto(address(usdc), BOB_X, 20e6, 100e6, uint64(block.timestamp + 1 days));
        vm.stopPrank();
        FortXPay.Order memory f = _order(address(usdc), alice, 5e6);
        pay.pay(f, _sign(ATT, _domain(block.chainid, address(pay)), keccak256(abi.encode(PAY, f.from, f.fromX, f.to, f.toX, f.token, f.amount, f.post, f.deadline))));
        o = _o(address(usdc), alice, 5e6);
        o.post = f.post;
        _no(o, FortRules.PostDone.selector);
    }

    function test_pausedOrWithoutAttester_nothingLeaves() public {
        vm.prank(guard);
        pay.pause();
        _no(_o(COIN, alice, 0.01 ether), FortRules.Closed.selector);
        vm.startPrank(owner);
        pay.unpause();
        pay.dropAttester();
        vm.stopPrank();
        _no(_o(COIN, alice, 0.01 ether), FortRules.Closed.selector);
        address next = vm.addr(0xBEEF);
        vm.prank(owner);
        pay.proposeAttester(next);
        vm.warp(block.timestamp + 48 hours);
        vm.prank(owner);
        pay.acceptAttester();
        FortRules.Order memory o = _o(COIN, alice, 0.01 ether);
        _no(o, FortRules.BadSignature.selector); // the old key
        hub.pay(o, list[0], _proof(list, 0), _sign(0xBEEF, _rulesDomain(block.chainid, address(hub)), _h(o)));
        assertEq(alice.balance, 0.01 ether);
    }

    function test_aTokenSwitchedOff() public {
        address[] memory t = new address[](1);
        t[0] = address(usdc);
        FortXPay.Cap[] memory c = new FortXPay.Cap[](1);
        c[0] = FortXPay.Cap({on: false, least: 1, each: 200e6, instant: 1, daily: 500e6});
        vm.prank(owner);
        pay.setCaps(t, c);
        _no(_o(address(usdc), alice, 1e6), FortRules.TokenOff.selector);
    }

    function test_placesWhereMoneyWouldBeLost() public {
        address[4] memory to = [bob, address(hub), address(pay), address(usdc)];
        for (uint256 i; i < to.length; i++) _no(_o(address(usdc), to[i], 1e6), FortRules.BadAccount.selector);
        FortRules.Order memory o = _o(COIN, address(0), 0.01 ether);
        o.toX = 0;
        _no(o, FortRules.BadAccount.selector);
    }

    // ---- money that does not arrive ----
    function test_refusedByTheRecipient_nothingHappened() public {
        address r = address(new Refuser());
        FortRules.Order memory o = _o(COIN, r, 0.01 ether);
        _no(o, FortRules.TransferFailed.selector);
        assertFalse(hub.postDone(o.post));
        assertEq(hub.budgetLeft(COIN), 0.3 ether);
    }

    function test_aTokenThatSaysNo() public {
        SaysFalse t = new SaysFalse();
        _caps(address(t), 1, 10, 10, 10);
        list.push(FortRules.Limit(address(t), 10, 10));
        vm.prank(bob);
        hub.set(BOB_X, uint64(block.timestamp + 1 days), _root(list));
        _no(_o(address(t), alice, 1), FortRules.TransferFailed.selector);
        // and money that is not there
        vm.deal(bob, 0.001 ether);
        _no(_o(COIN, alice, 0.01 ether), FortRules.TransferFailed.selector);
    }

    function test_aRecipientThatCallsBack() public {
        Greedy g = new Greedy(hub);
        FortRules.Order memory o = _o(COIN, address(g), 0.02 ether);
        bytes32[] memory p = _proof(list, 0);
        g.arm(abi.encodeCall(FortRules.pay, (o, list[0], p, _s(o)))); // the same order again, while it is being paid
        _go(o);
        assertEq(g.got(), 1);
        assertFalse(g.again());
        assertEq(address(g).balance, 0.02 ether);
        FortRules.Order memory a = _o(COIN, address(g), 0.02 ether);
        FortRules.Order memory b = _o(COIN, address(g), 0.03 ether);
        g.arm(abi.encodeCall(FortRules.pay, (b, list[0], p, _s(b)))); // another good order: paid too, and counted
        _go(a);
        assertTrue(g.again());
        assertEq(address(g).balance, 0.07 ether);
        _no(_o(COIN, alice, 0.031 ether), FortRules.OverLimit.selector);
    }

    // ---- the wallet keeps working for everything else ----
    function test_itTakesMoneyAndNFTsLikeBefore_theContractDoesNot() public {
        vm.deal(thief, 3 ether);
        vm.startPrank(thief);
        (bool ok,) = bob.call{value: 1 ether}("");
        assertTrue(ok);
        (ok,) = bob.call{value: 1}(hex"deadbeef00");
        assertTrue(ok, "money with a message");
        payable(bob).transfer(1); // 2,300 gas is enough
        (ok,) = address(hub).call{value: 1}("");
        assertFalse(ok);
        (ok,) = address(hub).call{value: 1}(hex"deadbeef");
        assertFalse(ok);
        vm.stopPrank();
        FortRules b = FortRules(payable(bob));
        uint256[] memory l;
        assertEq(b.onERC721Received(bob, bob, 1, ""), bytes4(0x150b7a02));
        assertEq(b.onERC1155Received(bob, bob, 1, 1, ""), bytes4(0xf23a6e61));
        assertEq(b.onERC1155BatchReceived(bob, bob, l, l, ""), bytes4(0xbc197c81));
        assertTrue(b.supportsInterface(0x01ffc9a7) && b.supportsInterface(0x150b7a02) && b.supportsInterface(0x4e2312e0) && b.supportsInterface(0x1626ba7e));
        assertFalse(b.supportsInterface(0xffffffff));
        vm.expectRevert(FortRules.NotHere.selector);
        hub.onERC721Received(bob, bob, 1, "");
        vm.expectRevert(FortRules.NotHere.selector);
        hub.onERC1155Received(bob, bob, 1, 1, "");
        vm.expectRevert(FortRules.NotHere.selector);
        hub.onERC1155BatchReceived(bob, bob, l, l, "");
    }

    function testFuzz_signaturesOfTheAddress(bytes32 hash, uint256 other) public view {
        FortRules b = FortRules(payable(bob));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(bobKey, hash);
        assertEq(b.isValidSignature(hash, abi.encodePacked(r, s, v)), bytes4(0x1626ba7e));
        assertEq(b.isValidSignature(keccak256(abi.encode(hash)), abi.encodePacked(r, s, v)), bytes4(0xffffffff));
        bytes memory short = abi.encodePacked(r, bytes32(uint256(s) | (uint256(v - 27) << 255))); // EIP-2098
        assertEq(b.isValidSignature(hash, short), bytes4(0x1626ba7e));
        assertEq(b.isValidSignature(keccak256(abi.encode(hash)), short), bytes4(0xffffffff));
        assertEq(b.isValidSignature(hash, abi.encodePacked(r, bytes32(uint256(s) | (uint256(28 - v) << 255)))), bytes4(0xffffffff));
        assertEq(b.isValidSignature(hash, new bytes(64)), bytes4(0xffffffff));
        assertEq(b.isValidSignature(hash, _twin(abi.encodePacked(r, s, v))), bytes4(0xffffffff));
        assertEq(b.isValidSignature(hash, ""), bytes4(0xffffffff));
        assertEq(b.isValidSignature(hash, new bytes(65)), bytes4(0xffffffff));
        other = bound(other, 1, 1e30);
        vm.assume(other != bobKey);
        (v, r, s) = vm.sign(other, hash);
        assertEq(b.isValidSignature(hash, abi.encodePacked(r, s, v)), bytes4(0xffffffff));
        assertEq(b.isValidSignature(hash, abi.encodePacked(r, bytes32(uint256(s) | (uint256(v - 27) << 255)))), bytes4(0xffffffff));
        assertEq(hub.isValidSignature(hash, abi.encodePacked(r, s, v)), bytes4(0xffffffff));
    }

    function test_aContractIsNeeded() public {
        vm.expectRevert(FortRules.BadAccount.selector);
        new FortRules(thief);
    }

    function test_domainFollowsTheNetwork() public {
        assertEq(hub.domainSeparator(), _rulesDomain(block.chainid, address(hub)));
        vm.chainId(999);
        assertEq(hub.domainSeparator(), _rulesDomain(999, address(hub)));
        _go(_o(COIN, alice, 0.01 ether));
    }

    // ---- whatever the amounts and the moments ----
    function testFuzz_neverPastTheLimits(uint256[12] memory amounts, uint32[12] memory waits) public {
        uint256 start = vm.getBlockTimestamp(); // not block.timestamp: the optimizer thinks it cannot change inside a test
        uint256 out;
        for (uint256 i; i < amounts.length; i++) {
            uint256 a = bound(amounts[i], 1, 30e6);
            vm.warp(vm.getBlockTimestamp() + bound(waits[i], 0, 8 hours));
            FortRules.Order memory o = _o(address(usdc), alice, a);
            bytes memory s = _s(o);
            try hub.pay(o, list[1], _proof(list, 1), s) {
                assertLe(a, 20e6);
                out += a;
            } catch {}
            assertEq(usdc.balanceOf(alice), out);
            // never more than one full day, plus what came back since the beginning
            assertLe(out, 100e6 + (100e6 * (vm.getBlockTimestamp() - start)) / 1 days + 12);
        }
    }
}

/// The same, with a delegation really signed by the person's key (EIP-7702), and what a simple transfer costs then.
/// forge-config: default.evm_version = "prague"
contract RulesDelegationTest is RulesBase {
    function test_aSignedDelegation() public {
        vm.etch(bob, "");
        assertFalse(hub.obeys(bob));
        _no(_o(COIN, alice, 0.01 ether), FortRules.NotObeying.selector);
        vm.signAndAttachDelegation(address(hub), bobKey);
        vm.prank(relayer);
        (bool ok,) = address(0xdead).call("");
        assertTrue(ok);
        assertEq(bob.code, abi.encodePacked(hex"ef0100", address(hub)));
        assertTrue(hub.obeys(bob));
        _go(_o(COIN, alice, 0.01 ether));
        _go(_o(address(usdc), address(0), 15e6));
        assertEq(alice.balance, 0.01 ether);
        // the person takes it back: their address is ordinary again, and the rule can do nothing
        vm.signAndAttachDelegation(address(0), bobKey);
        vm.prank(relayer);
        (ok,) = address(0xdead).call("");
        assertTrue(ok);
        assertEq(bob.code.length, 0);
        _no(_o(COIN, alice, 0.01 ether), FortRules.NotObeying.selector);
    }

    /// The reason of the warning about exchanges: taking money runs a little code, so 21,000 gas is not enough any more.
    function test_whatTakingMoneyCosts() public {
        vm.deal(thief, 1 ether);
        vm.startPrank(thief);
        uint256 g = gasleft();
        (bool ok,) = bob.call{value: 1, gas: 0}(""); // only the 2,300 that go with money
        g -= gasleft();
        assertTrue(ok);
        vm.stopPrank();
    }
}

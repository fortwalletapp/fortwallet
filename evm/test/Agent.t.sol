// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortAgent, FortAgents} from "../src/FortAgent.sol";

/// a dollar that answers like most tokens, answers nothing, or answers "no"
contract Dollar {
    mapping(address => uint256) public balanceOf;
    uint8 public mood; // 0: true. 1: nothing. 2: false

    function mint(address to, uint256 v) external {
        balanceOf[to] += v;
    }

    function set(uint8 m) external {
        mood = m;
    }

    function transfer(address to, uint256 v) external returns (bool) {
        require(balanceOf[msg.sender] >= v, "not enough");
        if (mood == 2) return false;
        balanceOf[msg.sender] -= v;
        balanceOf[to] += v;
        if (mood == 1) {
            assembly {
                return(0, 0)
            }
        }
        return true;
    }
}

/// a wallet that is a contract: it calls back while it receives coins, or refuses them
contract Caller {
    FortAgent internal p;
    bytes internal call_;
    bool public refuse;
    bool public tried;
    bool public passed;

    function set(FortAgent p_, bytes calldata c, bool r) external {
        (p, call_, refuse) = (p_, c, r);
    }

    receive() external payable {
        if (refuse) revert("no");
        if (call_.length != 0 && !tried) {
            tried = true;
            (passed,) = address(p).call(call_);
        }
    }
}

/// the time is always asked to the machine of the tests: the compiler keeps the one of the block for a whole function, and these tests move it
abstract contract AgentBase is Test {
    FortAgents internal shop;
    FortAgent internal p;
    Dollar internal usd;
    address internal owner = makeAddr("owner");
    address internal anna = makeAddr("anna");
    address internal bob = makeAddr("bob");
    address internal desk = makeAddr("desk"); // who brings the payments
    uint256 internal constant KEY = 0xA11CE;
    address internal agent = vm.addr(KEY);
    uint256 internal number;
    bytes32 internal constant PAY = keccak256("Pay(address token,address to,uint256 amount,uint256 fee,address feeTo,bytes32 ref,uint256 deadline)");
    bytes32 internal constant NOW = keccak256("Now(uint256 order,uint256 fee,address feeTo,bytes32 ref,uint256 deadline)");

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        shop = new FortAgents();
        usd = new Dollar();
        vm.deal(owner, 100 ether);
        p = open(rules(50e6, 200e6, 1e5));
        usd.mint(address(p), 1000e6);
    }

    function rules(uint128 each, uint128 day, uint128 fee) internal view returns (FortAgent.Rules memory r) {
        r.agent = agent;
        r.limits = new FortAgent.Limit[](1);
        r.limits[0] = FortAgent.Limit(address(usd), each, day, fee);
    }

    function open(FortAgent.Rules memory r) internal returns (FortAgent) {
        vm.prank(owner);
        return FortAgent(payable(shop.open(++number, r, new FortAgent.Order[](0))));
    }

    function digest(FortAgent q, bytes32 what) internal view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", q.domainSeparator(), what));
    }

    function sign(uint256 key, bytes32 what) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, what);
        return abi.encodePacked(r, s, v);
    }

    function signedPay(FortAgent q, uint256 key, address token, address to, uint256 amount, uint256 fee, bytes32 ref) internal view returns (bytes memory) {
        return sign(key, digest(q, keccak256(abi.encode(PAY, token, to, amount, fee, desk, ref, vm.getBlockTimestamp() + 60))));
    }

    uint256 internal refs;

    /// a payment as the site makes it: signed by the agent, brought by the desk
    function pay(address token, address to, uint256 amount, uint256 fee) internal {
        bytes32 ref = bytes32(++refs);
        bytes memory s = signedPay(p, KEY, token, to, amount, fee, ref);
        vm.prank(desk);
        p.pay(token, to, amount, fee, desk, ref, vm.getBlockTimestamp() + 60, s);
    }

    function payFails(address token, address to, uint256 amount, uint256 fee, bytes4 why) internal {
        bytes32 ref = bytes32(++refs);
        bytes memory s = signedPay(p, KEY, token, to, amount, fee, ref);
        vm.expectRevert(why);
        vm.prank(desk);
        p.pay(token, to, amount, fee, desk, ref, vm.getBlockTimestamp() + 60, s);
        assertFalse(p.used(ref));
    }

    function run(uint256 id, uint256 fee) internal {
        bytes32 ref = bytes32(++refs);
        bytes memory s = sign(KEY, digest(p, keccak256(abi.encode(NOW, id, fee, desk, ref, vm.getBlockTimestamp() + 60))));
        vm.prank(desk);
        p.run(id, fee, desk, ref, vm.getBlockTimestamp() + 60, s);
    }

    function runFails(uint256 id, uint256 fee, bytes4 why) internal {
        bytes32 ref = bytes32(++refs);
        bytes memory s = sign(KEY, digest(p, keccak256(abi.encode(NOW, id, fee, desk, ref, vm.getBlockTimestamp() + 60))));
        vm.expectRevert(why);
        vm.prank(desk);
        p.run(id, fee, desk, ref, vm.getBlockTimestamp() + 60, s);
    }

    function one(FortAgent.Order memory o) internal pure returns (FortAgent.Order[] memory l) {
        l = new FortAgent.Order[](1);
        l[0] = o;
    }

    function ids(uint256 a) internal pure returns (uint256[] memory l) {
        l = new uint256[](1);
        l[0] = a;
    }
}

contract AgentTest is AgentBase {
    // ---------------------------------------------------------------- the pocket is made

    function test_EachAgentHasItsOwnContract_AtAnAddressKnownBefore() public {
        address there = shop.addressOf(owner, 77);
        assertEq(there.code.length, 0);
        vm.prank(owner);
        FortAgent q = FortAgent(payable(shop.open{value: 1 ether}(77, rules(1, 2, 3), new FortAgent.Order[](0))));
        assertEq(address(q), there);
        assertEq(there.code.length, 45);
        assertTrue(shop.made(there));
        assertEq(q.owner(), owner);
        assertEq(q.agent(), agent);
        assertEq(there.balance, 1 ether);
        vm.prank(owner);
        vm.expectRevert(FortAgents.NotMade.selector); // one number, one pocket
        shop.open(77, rules(1, 2, 3), new FortAgent.Order[](0));
        vm.prank(bob); // the same number for somebody else is another address
        assertTrue(shop.open(77, rules(1, 2, 3), new FortAgent.Order[](0)) != there);
    }

    function test_NobodyBeginsItAgain() public {
        vm.expectRevert(FortAgent.NotAllowed.selector);
        p.begin(bob, rules(1, 2, 3), new FortAgent.Order[](0));
        FortAgent model = FortAgent(payable(shop.model()));
        vm.expectRevert(FortAgent.NotAllowed.selector); // nor the one that holds the code
        model.begin(bob, rules(1, 2, 3), new FortAgent.Order[](0));
    }

    function test_ItsFirstOrdersAreThereFromTheStart() public {
        FortAgent.Order memory o = FortAgent.Order(address(usd), anna, 7e6, 1e5, uint40(block.timestamp), 30 days, 0, 12);
        vm.prank(owner);
        p = FortAgent(payable(shop.open(78, rules(0, 0, 0), one(o))));
        usd.mint(address(p), 20e6);
        FortAgent.Kept[] memory l = p.ordersFrom(0, 10);
        assertEq(l.length, 1);
        assertEq(l[0].order.to, anna);
        assertEq(l[0].order.times, 12);
        run(0, 1e5);
        assertEq(usd.balanceOf(anna), 7e6);
    }

    function test_APocketIsNeverForNobody() public {
        // the same small copy, made by somebody else: whoever begins it cannot leave it without an owner
        bytes memory code = abi.encodePacked(hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", shop.model(), hex"5af43d82803e903d91602b57fd5bf3");
        address q;
        assembly {
            q := create(0, add(code, 32), mload(code))
        }
        vm.expectRevert(FortAgent.NotAllowed.selector);
        FortAgent(payable(q)).begin(address(0), rules(1, 2, 3), new FortAgent.Order[](0));
        FortAgent(payable(q)).begin(bob, rules(1, 2, 3), new FortAgent.Order[](0));
        assertEq(FortAgent(payable(q)).owner(), bob);
        assertFalse(shop.made(q));
    }

    function test_ATokenThatIsGoneIsNotAPayment() public {
        vm.etch(address(usd), ""); // its contract destroyed itself: a call to it answers nothing, and says yes
        payFails(address(usd), anna, 1e6, 0, FortAgent.TransferFailed.selector);
    }

    function test_ASignatureHasOneLengthOnly() public {
        bytes32 ref = bytes32(++refs);
        bytes memory s = signedPay(p, KEY, address(usd), anna, 5e6, 0, ref);
        vm.expectRevert(FortAgent.BadSignature.selector);
        p.pay(address(usd), anna, 5e6, 0, desk, ref, vm.getBlockTimestamp() + 60, abi.encodePacked(s, uint8(1)));
        p.pay(address(usd), anna, 5e6, 0, desk, ref, vm.getBlockTimestamp() + 60, s);
        assertEq(usd.balanceOf(anna), 5e6);
    }

    function test_TheFeeGoesWhereTheAgentSaid_NotToWhoeverBringsIt() public {
        bytes32 ref = bytes32(++refs);
        bytes memory s = signedPay(p, KEY, address(usd), anna, 5e6, 4e4, ref);
        vm.prank(bob); // somebody takes it from the crowd, and brings it first
        p.pay(address(usd), anna, 5e6, 4e4, desk, ref, vm.getBlockTimestamp() + 60, s);
        assertEq(usd.balanceOf(desk), 4e4);
        assertEq(usd.balanceOf(bob), 0);
    }

    // ---------------------------------------------------------------- what the agent pays

    function test_ItPays_AndWhoeverBroughtItIsPaidBack() public {
        pay(address(usd), anna, 12e6, 4e4);
        assertEq(usd.balanceOf(anna), 12e6);
        assertEq(usd.balanceOf(desk), 4e4);
        assertEq(usd.balanceOf(address(p)), 1000e6 - 12e6 - 4e4);
        assertEq(p.spent(address(usd)), 12e6 + 4e4);
    }

    function test_ItPaysInTheCoinOfTheNetwork() public {
        FortAgent.Rules memory r = rules(50e6, 200e6, 1e5);
        r.limits[0] = FortAgent.Limit(address(0), 0.01 ether, 0.02 ether, 0.0001 ether);
        vm.prank(owner);
        p.change(r);
        vm.deal(address(p), 1 ether);
        pay(address(0), anna, 0.01 ether, 0.0001 ether);
        assertEq(anna.balance, 0.01 ether);
        assertEq(desk.balance, 0.0001 ether);
        pay(address(usd), anna, 1e6, 0); // the money that was not named kept its limit
        payFails(address(0), anna, 0.01 ether, 0, FortAgent.OverDay.selector);
    }

    function test_NeverMoreThanWhatItsOwnerWrote() public {
        payFails(address(usd), anna, 50e6 + 1, 0, FortAgent.OverEach.selector);
        payFails(address(usd), anna, 1e6, 1e5 + 1, FortAgent.FeeTooHigh.selector);
        payFails(address(usd), anna, 0, 0, FortAgent.BadAmount.selector);
        payFails(address(0), anna, 1, 0, FortAgent.OverEach.selector); // a money without a limit is not paid
        for (uint256 i; i < 3; i++) pay(address(usd), anna, 50e6, 0);
        payFails(address(usd), anna, 50e6, 1, FortAgent.OverDay.selector); // the fee counts too
        pay(address(usd), anna, 50e6, 0);
        payFails(address(usd), anna, 1, 0, FortAgent.OverDay.selector);
    }

    function step(uint256 t) internal pure returns (uint256) {
        return t - t % 4 hours; // not with numbers written in the code: the compiler divides those without rounding
    }

    function test_TwentyFourHours() public {
        vm.warp(step(1_800_000_000) + 4 hours - 1); // the last second of a step
        for (uint256 i; i < 4; i++) pay(address(usd), anna, 50e6, 0);
        vm.warp(vm.getBlockTimestamp() + 24 hours);
        payFails(address(usd), anna, 1, 0, FortAgent.OverDay.selector);
        vm.warp(vm.getBlockTimestamp() + 1);
        pay(address(usd), anna, 50e6, 0); // 24 hours and a second later
        vm.warp(step(1_900_000_000)); // the first second of a step: it takes up to 28 hours
        for (uint256 i; i < 4; i++) pay(address(usd), anna, 50e6, 0);
        vm.warp(vm.getBlockTimestamp() + 28 hours - 1);
        payFails(address(usd), anna, 1, 0, FortAgent.OverDay.selector);
        vm.warp(vm.getBlockTimestamp() + 1);
        pay(address(usd), anna, 50e6, 0);
    }

    /// whatever the moments and the amounts: in any 24 hours, never more than the limit
    function testFuzz_InAny24Hours(uint32[24] memory waits, uint64[24] memory amounts) public {
        usd.mint(address(p), 1e18);
        uint256[24] memory when;
        uint256[24] memory left;
        for (uint256 i; i < 24; i++) {
            vm.warp(vm.getBlockTimestamp() + waits[i] % 9 hours);
            uint256 v = uint256(amounts[i]) % 50e6 + 1;
            bytes32 ref = bytes32(++refs);
            bytes memory s = signedPay(p, KEY, address(usd), anna, v, 1e4, ref);
            when[i] = vm.getBlockTimestamp();
            try p.pay(address(usd), anna, v, 1e4, desk, ref, vm.getBlockTimestamp() + 60, s) {
                left[i] = v + 1e4;
            } catch {}
            uint256 sum;
            for (uint256 k; k <= i; k++) if (when[k] > vm.getBlockTimestamp() - 24 hours) sum += left[k];
            assertLe(sum, 200e6);
            assertLe(sum, p.spent(address(usd)));
        }
    }

    function test_OnlyTheKeyOfTheAgent_AndOnce() public {
        bytes32 ref = bytes32(uint256(1));
        uint256 end = vm.getBlockTimestamp() + 60;
        bytes memory s = signedPay(p, 0xBAD, address(usd), anna, 1e6, 0, ref);
        vm.expectRevert(FortAgent.BadSignature.selector);
        p.pay(address(usd), anna, 1e6, 0, desk, ref, end, s);
        s = signedPay(p, KEY, address(usd), anna, 1e6, 0, ref);
        vm.expectRevert(FortAgent.BadSignature.selector); // one unit more than what was signed
        p.pay(address(usd), anna, 1e6 + 1, 0, desk, ref, end, s);
        vm.expectRevert(FortAgent.BadSignature.selector); // somebody else
        p.pay(address(usd), bob, 1e6, 0, desk, ref, end, s);
        vm.expectRevert(FortAgent.BadSignature.selector); // the fee for somebody else
        p.pay(address(usd), anna, 1e6, 0, bob, ref, end, s);
        vm.expectRevert(FortAgent.BadSignature.selector); // another time
        p.pay(address(usd), anna, 1e6, 0, desk, ref, end + 1, s);
        vm.expectRevert(FortAgent.BadSignature.selector);
        p.pay(address(usd), anna, 1e6, 0, desk, ref, end, hex"1234");
        vm.expectRevert(FortAgent.BadSignature.selector); // nothing, from somebody who is not the agent
        p.pay(address(usd), anna, 1e6, 0, desk, ref, end, "");
        p.pay(address(usd), anna, 1e6, 0, desk, ref, end, s);
        vm.expectRevert(FortAgent.WasUsed.selector);
        p.pay(address(usd), anna, 1e6, 0, desk, ref, end, s);
        vm.warp(end + 1);
        vm.expectRevert(FortAgent.TooLate.selector);
        p.pay(address(usd), anna, 1e6, 0, desk, bytes32(uint256(2)), end, s);
    }

    function test_TheOtherHalfOfASignatureIsRefused() public {
        bytes32 ref = bytes32(uint256(1));
        bytes32 d = digest(p, keccak256(abi.encode(PAY, address(usd), anna, uint256(1e6), uint256(0), desk, ref, vm.getBlockTimestamp() + 60)));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(KEY, d);
        bytes32 t = bytes32(0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141 - uint256(s));
        vm.expectRevert(FortAgent.BadSignature.selector);
        p.pay(address(usd), anna, 1e6, 0, desk, ref, vm.getBlockTimestamp() + 60, abi.encodePacked(r, t, v == 27 ? uint8(28) : uint8(27)));
    }

    function test_ASignatureOpensOnePocketOnOneNetwork() public {
        FortAgent q = open(rules(50e6, 200e6, 1e5));
        usd.mint(address(q), 100e6);
        bytes32 ref = bytes32(uint256(1));
        bytes memory s = signedPay(p, KEY, address(usd), anna, 1e6, 0, ref);
        vm.expectRevert(FortAgent.BadSignature.selector);
        q.pay(address(usd), anna, 1e6, 0, desk, ref, vm.getBlockTimestamp() + 60, s);
        vm.chainId(999);
        vm.expectRevert(FortAgent.BadSignature.selector);
        p.pay(address(usd), anna, 1e6, 0, desk, ref, vm.getBlockTimestamp() + 60, s);
    }

    function test_TheAgentItselfNeedsNoSignature() public {
        vm.prank(agent);
        p.pay(address(usd), anna, 1e6, 0, address(0), bytes32(uint256(1)), vm.getBlockTimestamp(), "");
        assertEq(usd.balanceOf(anna), 1e6);
        vm.prank(agent);
        vm.expectRevert(FortAgent.OverEach.selector); // and has the same limits
        p.pay(address(usd), anna, 51e6, 0, address(0), bytes32(uint256(2)), vm.getBlockTimestamp(), "");
    }

    function test_OnlyThePeopleOfTheList() public {
        FortAgent.Rules memory r = rules(50e6, 200e6, 1e5);
        r.listed = true;
        r.add = new address[](1);
        r.add[0] = anna;
        vm.prank(owner);
        p.change(r);
        pay(address(usd), anna, 1e6, 1e4); // the fee goes to whoever brings it: it is not in the list, and it is small
        pay(address(usd), owner, 1e6, 0); // the owner never has to be in the list
        payFails(address(usd), bob, 1e6, 0, FortAgent.NotListed.selector);
        r.add[0] = bob;
        r.remove = new address[](1);
        r.remove[0] = anna;
        vm.prank(owner);
        p.change(r);
        pay(address(usd), bob, 1e6, 0);
        payFails(address(usd), anna, 1e6, 0, FortAgent.NotListed.selector);
    }

    function test_NobodyThatWouldLoseIt() public {
        payFails(address(usd), address(0), 1e6, 0, FortAgent.BadPerson.selector);
        payFails(address(usd), address(p), 1e6, 0, FortAgent.BadPerson.selector);
        payFails(address(usd), address(usd), 1e6, 0, FortAgent.BadPerson.selector);
    }

    // ---------------------------------------------------------------- its end, its stop, its key

    function test_ItsLastDay() public {
        FortAgent.Rules memory r = rules(50e6, 200e6, 1e5);
        r.until = uint40(vm.getBlockTimestamp() + 1 days);
        vm.prank(owner);
        p.change(r);
        vm.warp(r.until);
        pay(address(usd), anna, 1e6, 0);
        vm.warp(vm.getBlockTimestamp() + 1);
        payFails(address(usd), anna, 1e6, 0, FortAgent.TooLate.selector);
        vm.prank(owner);
        vm.expectRevert(FortAgent.NotAllowed.selector); // a day that is over already
        p.change(r);
    }

    function test_ItsOwnerStopsIt() public {
        vm.prank(owner);
        p.stop(true);
        payFails(address(usd), anna, 1e6, 0, FortAgent.IsStopped.selector);
        vm.prank(agent);
        vm.expectRevert(FortAgent.IsStopped.selector);
        p.pay(address(usd), anna, 1e6, 0, address(0), bytes32(uint256(99)), vm.getBlockTimestamp(), "");
        vm.prank(owner);
        p.stop(false);
        pay(address(usd), anna, 1e6, 0);
    }

    function test_AnotherKey_TheOldOneIsWorthNothing() public {
        bytes32 ref = bytes32(uint256(1));
        bytes memory old = signedPay(p, KEY, address(usd), anna, 1e6, 0, ref);
        FortAgent.Rules memory r = rules(50e6, 200e6, 1e5);
        r.agent = vm.addr(0xB0B);
        vm.prank(owner);
        p.change(r);
        vm.expectRevert(FortAgent.BadSignature.selector);
        p.pay(address(usd), anna, 1e6, 0, desk, ref, vm.getBlockTimestamp() + 60, old);
        p.pay(address(usd), anna, 1e6, 0, desk, ref, vm.getBlockTimestamp() + 60, signedPay(p, 0xB0B, address(usd), anna, 1e6, 0, ref));
        r.agent = address(0); // no agent at all: a signature that means nothing recovers nobody, and nobody is not the agent
        vm.prank(owner);
        p.change(r);
        vm.expectRevert(FortAgent.BadSignature.selector);
        p.pay(address(usd), anna, 1e6, 0, desk, bytes32(uint256(2)), vm.getBlockTimestamp() + 60, new bytes(65));
    }

    // ---------------------------------------------------------------- orders

    function test_AnOrderOfItsOwner() public {
        // an agent that decides nothing: no limit, so it can pay nobody by itself
        p = open(rules(0, 0, 0));
        usd.mint(address(p), 100e6);
        uint40 first = uint40(vm.getBlockTimestamp() + 1 days);
        vm.prank(owner);
        p.order(one(FortAgent.Order(address(usd), anna, 20e6, 5e4, first, 7 days, first + 21 days, 3)));
        payFails(address(usd), anna, 1, 0, FortAgent.OverEach.selector);
        runFails(0, 0, FortAgent.TooEarly.selector);
        vm.warp(first);
        runFails(0, 5e4 + 1, FortAgent.FeeTooHigh.selector);
        run(0, 5e4);
        assertEq(usd.balanceOf(anna), 20e6);
        assertEq(usd.balanceOf(desk), 5e4);
        runFails(0, 0, FortAgent.TooEarly.selector);
        vm.warp(vm.getBlockTimestamp() + 7 days - 1);
        runFails(0, 0, FortAgent.TooEarly.selector);
        vm.warp(vm.getBlockTimestamp() + 1);
        run(0, 0);
        vm.warp(vm.getBlockTimestamp() + 7 days);
        run(0, 0);
        assertEq(usd.balanceOf(anna), 60e6);
        vm.warp(vm.getBlockTimestamp() + 7 days);
        runFails(0, 0, FortAgent.BadOrder.selector); // three times were asked
        FortAgent.Kept[] memory l = p.ordersFrom(0, 10);
        assertEq(l.length, 1);
        assertEq(l[0].done, 3);
        assertEq(l[0].order.to, anna);
    }

    function test_AnOrderThatIsOver_Cancelled_OrStopped() public {
        uint40 t = uint40(vm.getBlockTimestamp());
        FortAgent.Order[] memory l = new FortAgent.Order[](2);
        l[0] = FortAgent.Order(address(usd), anna, 1e6, 0, 0, 1 hours, t + 1 days, 100);
        l[1] = FortAgent.Order(address(usd), bob, 2e6, 0, 0, 1 hours, 0, 100);
        vm.prank(owner);
        p.order(l);
        run(0, 0);
        run(1, 0);
        vm.warp(t + 1 days + 1);
        runFails(0, 0, FortAgent.TooLate.selector);
        run(1, 0);
        vm.prank(owner);
        p.cancel(ids(1));
        vm.warp(vm.getBlockTimestamp() + 1 days);
        runFails(1, 0, FortAgent.BadOrder.selector);
        runFails(2, 0, FortAgent.BadOrder.selector); // there is none
        vm.startPrank(owner);
        p.order(one(FortAgent.Order(address(usd), bob, 2e6, 0, 0, 0, 0, 1)));
        p.stop(true);
        vm.stopPrank();
        runFails(2, 0, FortAgent.IsStopped.selector);
        assertEq(usd.balanceOf(anna), 1e6);
        assertEq(usd.balanceOf(bob), 4e6);
        assertEq(p.spent(address(usd)), 0); // what the owner decided does not count in what the agent may decide
    }

    function test_OrdersThatCannotBe() public {
        uint40 t = uint40(vm.getBlockTimestamp());
        FortAgent.Order memory good = FortAgent.Order(address(usd), anna, 1e6, 0, 0, 1 hours, 0, 2);
        vm.startPrank(owner);
        FortAgent.Order memory o = good;
        o.to = address(0);
        vm.expectRevert(FortAgent.BadPerson.selector);
        p.order(one(o));
        o.to = address(p);
        vm.expectRevert(FortAgent.BadPerson.selector);
        p.order(one(o));
        o.to = address(usd);
        vm.expectRevert(FortAgent.BadPerson.selector);
        p.order(one(o));
        o.to = anna;
        o.token = address(0x1234); // nothing there
        vm.expectRevert(FortAgent.BadOrder.selector);
        p.order(one(o));
        o.token = address(usd);
        o.amount = 0;
        vm.expectRevert(FortAgent.BadAmount.selector);
        p.order(one(o));
        o.amount = 1e6;
        o.times = 0;
        vm.expectRevert(FortAgent.BadOrder.selector);
        p.order(one(o));
        o.times = 2;
        o.every = 1 hours - 1;
        vm.expectRevert(FortAgent.BadOrder.selector);
        p.order(one(o));
        o.every = 1 hours;
        o.until = t;
        vm.expectRevert(FortAgent.BadOrder.selector);
        p.order(one(o));
        (o.from, o.until) = (t + 2 days, t + 1 days);
        vm.expectRevert(FortAgent.BadOrder.selector);
        p.order(one(o));
        vm.expectRevert(FortAgent.TooMany.selector);
        p.order(new FortAgent.Order[](0));
        vm.expectRevert(FortAgent.TooMany.selector);
        p.order(new FortAgent.Order[](51));
        vm.expectRevert(FortAgent.BadOrder.selector);
        p.cancel(ids(0));
        (o.from, o.until) = (0, 0);
        p.order(one(o));
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- the owner

    function test_OnlyTheOwnerChangesAnything() public {
        FortAgent.Rules memory r = rules(1, 1, 1);
        address[2] memory others = [bob, agent];
        for (uint256 i; i < 2; i++) {
            vm.startPrank(others[i]);
            vm.expectRevert(FortAgent.NotAllowed.selector);
            p.change(r);
            vm.expectRevert(FortAgent.NotAllowed.selector);
            p.stop(true);
            vm.expectRevert(FortAgent.NotAllowed.selector);
            p.order(one(FortAgent.Order(address(usd), bob, 1e6, 0, 0, 0, 0, 1)));
            vm.expectRevert(FortAgent.NotAllowed.selector);
            p.cancel(ids(0));
            vm.expectRevert(FortAgent.NotAllowed.selector);
            p.take(address(usd), 1, address(0));
            vm.stopPrank();
        }
    }

    function test_TheOwnerTakesEverythingBack_AtAnyMoment() public {
        vm.deal(address(p), 2 ether);
        uint256 had = owner.balance;
        vm.startPrank(owner);
        p.stop(true); // stopped or not
        p.take(address(usd), 400e6, address(0));
        assertEq(usd.balanceOf(owner), 400e6);
        p.take(address(usd), 100e6, anna); // or sends it to somebody: the payments that the agent asks for
        assertEq(usd.balanceOf(anna), 100e6);
        p.take(address(usd), type(uint256).max, address(0));
        assertEq(usd.balanceOf(owner), 900e6);
        p.take(address(0), type(uint256).max, address(0));
        assertEq(owner.balance, had + 2 ether);
        vm.expectRevert(FortAgent.BadAmount.selector);
        p.take(address(usd), 1, address(0));
        vm.expectRevert(FortAgent.BadPerson.selector);
        p.take(address(usd), 1, address(p));
        vm.expectRevert(FortAgent.BadPerson.selector);
        p.take(address(usd), 1, address(usd));
        vm.stopPrank();
    }

    function test_WhatCannotBeWritten() public {
        vm.startPrank(owner);
        FortAgent.Rules memory r = rules(1, 1, 1);
        r.limits[0].token = address(0x1234);
        vm.expectRevert(FortAgent.BadOrder.selector); // no contract there
        p.change(r);
        r.limits[0].token = address(usd);
        r.agent = address(p);
        vm.expectRevert(FortAgent.NotAllowed.selector);
        p.change(r);
        r.agent = agent;
        r.add = new address[](1);
        vm.expectRevert(FortAgent.BadPerson.selector);
        p.change(r);
        r.add = new address[](201);
        vm.expectRevert(FortAgent.TooMany.selector);
        p.change(r);
        r.add = new address[](0);
        r.remove = new address[](201);
        vm.expectRevert(FortAgent.TooMany.selector);
        p.change(r);
        r.remove = new address[](0);
        r.limits = new FortAgent.Limit[](51);
        vm.expectRevert(FortAgent.TooMany.selector);
        p.change(r);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- tokens and wallets that are not like the others

    function test_TokensThatAnswerDifferently() public {
        usd.set(1);
        pay(address(usd), anna, 1e6, 1e4); // nothing: like Tether on Ethereum
        assertEq(usd.balanceOf(anna), 1e6);
        usd.set(2);
        payFails(address(usd), anna, 1e6, 0, FortAgent.TransferFailed.selector);
        vm.prank(owner);
        vm.expectRevert(FortAgent.TransferFailed.selector);
        p.take(address(usd), 1, address(0));
        usd.set(0);
        vm.prank(owner);
        p.take(address(usd), type(uint256).max, address(0));
        payFails(address(usd), anna, 1e6, 0, FortAgent.TransferFailed.selector); // empty
    }

    function test_AWalletThatCallsBack_OrRefuses() public {
        FortAgent.Rules memory r = rules(50e6, 200e6, 1e5);
        r.limits[0] = FortAgent.Limit(address(0), 1 ether, 10 ether, 0);
        vm.prank(owner);
        p.change(r);
        vm.deal(address(p), 5 ether);
        Caller c = new Caller();
        bytes32 ref = bytes32(uint256(500));
        bytes memory s = signedPay(p, KEY, address(0), address(c), 1 ether, 0, ref);
        c.set(p, abi.encodeCall(FortAgent.pay, (address(0), address(c), 1 ether, 0, desk, ref, vm.getBlockTimestamp() + 60, s)), false); // a second payment, signed too, asked in the middle of the first
        pay(address(0), address(c), 1 ether, 0);
        assertTrue(c.tried());
        assertFalse(c.passed());
        assertEq(address(c).balance, 1 ether);
        c.set(p, "", true);
        payFails(address(0), address(c), 1 ether, 0, FortAgent.TransferFailed.selector);
        assertEq(address(p).balance, 4 ether);
    }

    /// an owner that is a contract, and that asks for its money while it is paid
    function test_AnOwnerThatCallsBack() public {
        Caller c = new Caller();
        FortAgent.Rules memory r = rules(0, 0, 0);
        r.limits[0] = FortAgent.Limit(address(0), 1 ether, 10 ether, 0);
        vm.deal(address(c), 5 ether);
        vm.prank(address(c));
        p = FortAgent(payable(shop.open{value: 5 ether}(1, r, new FortAgent.Order[](0))));
        c.set(p, abi.encodeCall(FortAgent.take, (address(0), type(uint256).max, address(0))), false);
        pay(address(0), address(c), 1 ether, 0);
        assertTrue(c.tried());
        assertFalse(c.passed());
        assertEq(address(p).balance, 4 ether);
    }

    // ---------------------------------------------------------------- reading

    function test_AllInOneQuestion() public {
        vm.deal(address(p), 3);
        pay(address(usd), anna, 2e6, 1e4);
        address[] memory l = new address[](2);
        (l[0], l[1]) = (address(usd), address(0));
        (address o, address a, uint40 u, bool li, bool st, uint256 n, uint256[5][] memory s) = p.look(l);
        assertEq(o, owner);
        assertEq(a, agent);
        assertEq(u, 0);
        assertFalse(li);
        assertFalse(st);
        assertEq(n, 0);
        assertEq(s[0][0], 50e6);
        assertEq(s[0][1], 200e6);
        assertEq(s[0][2], 1e5);
        assertEq(s[0][3], 2e6 + 1e4);
        assertEq(s[0][4], 1000e6 - 2e6 - 1e4);
        assertEq(s[1][0], 0);
        assertEq(s[1][4], 3);
        assertEq(p.ordersFrom(0, 5).length, 0);
        FortAgent.Order[] memory m = new FortAgent.Order[](5);
        for (uint256 i; i < 5; i++) m[i] = FortAgent.Order(address(usd), anna, uint128(i + 1), 0, 0, 0, 0, 1);
        vm.prank(owner);
        p.order(m);
        assertEq(p.ordersFrom(1, 2).length, 2);
        assertEq(p.ordersFrom(1, 2)[0].order.amount, 2);
        assertEq(p.ordersFrom(3, 50).length, 2);
        assertEq(p.ordersFrom(5, 50).length, 0);
    }

    function test_TheGasOfEachStep() public {
        vm.prank(owner);
        uint256 g = gasleft();
        shop.open(1234, rules(1, 2, 3), new FortAgent.Order[](0));
        emit log_named_uint("open a pocket", g - gasleft());
        bytes memory s = signedPay(p, KEY, address(usd), anna, 1e6, 1e4, bytes32(uint256(9)));
        vm.prank(desk);
        g = gasleft();
        p.pay(address(usd), anna, 1e6, 1e4, desk, bytes32(uint256(9)), vm.getBlockTimestamp() + 60, s);
        emit log_named_uint("a first payment", g - gasleft());
        s = signedPay(p, KEY, address(usd), anna, 1e6, 1e4, bytes32(uint256(10)));
        vm.prank(desk);
        g = gasleft();
        p.pay(address(usd), anna, 1e6, 1e4, desk, bytes32(uint256(10)), vm.getBlockTimestamp() + 60, s);
        emit log_named_uint("the next one", g - gasleft());
    }
}

/// somebody who does everything, in any order
contract Hands is Test {
    FortAgent public p;
    Dollar public usd;
    address public owner;
    uint256 internal constant KEY = 0xA11CE;
    uint256 public refs;
    uint256 public day; // the limit that is written now
    uint256 public put; // all that came
    uint256 public back; // what the owner took
    uint256 public paid; // what the agent paid, with the fees
    uint256 public ordered; // what the orders paid
    uint256[] internal when;
    uint256[] internal out;
    uint256 public since; // the limit has been the same since then
    bytes32 internal constant PAY = keccak256("Pay(address token,address to,uint256 amount,uint256 fee,address feeTo,bytes32 ref,uint256 deadline)");
    bytes32 internal constant NOW = keccak256("Now(uint256 order,uint256 fee,address feeTo,bytes32 ref,uint256 deadline)");

    constructor(FortAgent p_, Dollar usd_, address owner_, uint256 day_, uint256 put_) {
        (p, usd, owner, day, put, since) = (p_, usd_, owner_, day_, put_, vm.getBlockTimestamp());
    }

    function _sign(bytes32 what) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(KEY, keccak256(abi.encodePacked("\x19\x01", p.domainSeparator(), what)));
        return abi.encodePacked(r, s, v);
    }

    function wait(uint32 t) external {
        vm.warp(vm.getBlockTimestamp() + t % 10 hours);
    }

    function fill(uint64 v) external {
        uint256 x = v % 300e6;
        usd.mint(address(p), x);
        put += x;
    }

    function pay(uint64 v, uint32 f, uint8 who) external {
        (uint256 amount, uint256 fee, bytes32 ref) = (uint256(v) % 80e6, uint256(f) % 2e5, bytes32(++refs));
        address to = address(uint160(0x1000 + who % 5));
        try p.pay(address(usd), to, amount, fee, address(0xFEE), ref, vm.getBlockTimestamp(), _sign(keccak256(abi.encode(PAY, address(usd), to, amount, fee, address(0xFEE), ref, vm.getBlockTimestamp())))) {
            paid += amount + fee;
            when.push(vm.getBlockTimestamp());
            out.push(amount + fee);
        } catch {}
    }

    function order(uint64 v, uint8 times, uint32 every) external {
        FortAgent.Order[] memory l = new FortAgent.Order[](1);
        l[0] = FortAgent.Order(address(usd), address(0xF1ED), uint128(uint256(v) % 30e6 + 1), 1e4, 0, uint40(every % 2 days + 1 hours), 0, uint16(times % 4 + 1));
        vm.prank(owner);
        p.order(l);
    }

    function run(uint8 id, uint16 f) external {
        (uint256 fee, bytes32 ref) = (uint256(f) % 12_000, bytes32(++refs));
        uint256 had = usd.balanceOf(address(p));
        try p.run(id % 8, fee, address(0xFEE), ref, vm.getBlockTimestamp(), _sign(keccak256(abi.encode(NOW, uint256(id % 8), fee, address(0xFEE), ref, vm.getBlockTimestamp())))) {
            ordered += had - usd.balanceOf(address(p));
        } catch {}
    }

    function cancel(uint8 id) external {
        uint256[] memory l = new uint256[](1);
        l[0] = id % 8;
        vm.prank(owner);
        try p.cancel(l) {} catch {}
    }

    function take(uint64 v) external {
        uint256 had = usd.balanceOf(address(p));
        vm.prank(owner);
        try p.take(address(usd), uint256(v) % 100e6, address(0)) {
            back += had - usd.balanceOf(address(p));
        } catch {}
    }

    function limit(uint64 d) external {
        FortAgent.Rules memory r;
        r.agent = vm.addr(KEY);
        r.limits = new FortAgent.Limit[](1);
        day = uint256(d) % 300e6;
        r.limits[0] = FortAgent.Limit(address(usd), 50e6, uint128(day), 1e5);
        vm.prank(owner);
        p.change(r);
        since = vm.getBlockTimestamp();
    }

    /// the most that left in 24 hours, looking back from each payment made under the limit of now
    function worst() external view returns (uint256 most) {
        for (uint256 i; i < when.length; i++) {
            if (when[i] <= since) continue;
            uint256 sum;
            for (uint256 k; k <= i; k++) if (when[k] > when[i] - 24 hours) sum += out[k];
            if (sum > most) most = sum;
        }
    }
}

contract AgentInvariants is AgentBase {
    Hands internal h;

    function setUp() public override {
        super.setUp();
        h = new Hands(p, usd, owner, 200e6, 1000e6);
        targetContract(address(h));
    }

    /// every dollar is in the pocket, or left by one of the four ways
    function invariant_EveryDollarIsSomewhere() public view {
        assertEq(usd.balanceOf(address(p)) + h.back() + h.paid() + h.ordered(), h.put());
    }

    /// in any 24 hours that end now, the agent never decided more than what its owner wrote
    function invariant_NeverMoreInADay() public view {
        assertLe(h.worst(), h.day());
    }

    /// an order never pays more times than it says
    function invariant_OrdersEnd() public view {
        FortAgent.Kept[] memory l = p.ordersFrom(0, 1000);
        uint256 most;
        for (uint256 i; i < l.length; i++) {
            if (l[i].order.times != 0) assertLe(l[i].done, l[i].order.times);
            most += uint256(l[i].done) * (uint256(l[i].order.amount) + 1e4);
        }
        assertLe(h.ordered(), most);
    }
}

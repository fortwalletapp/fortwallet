// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {XPayBase} from "./XPayBase.sol";
import {FortXPay} from "../src/FortXPay.sol";
import {MockToken} from "./MockToken.sol";

/// Answers nothing, like USDT on Ethereum.
contract SilentToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 a) external { balanceOf[to] += a; }
    function approve(address s, uint256 a) external { allowance[msg.sender][s] = a; }
    function transfer(address to, uint256 a) external { balanceOf[msg.sender] -= a; balanceOf[to] += a; }
    function transferFrom(address f, address to, uint256 a) external { allowance[f][msg.sender] -= a; balanceOf[f] -= a; balanceOf[to] += a; }
}

/// Keeps 1 % of every transfer.
contract TaxToken is MockToken {
    function transferFrom(address f, address to, uint256 a) public override returns (bool) {
        allowance[f][msg.sender] -= a;
        balanceOf[f] -= a;
        balanceOf[to] += a - a / 100;
        return true;
    }
}

/// Says "false" instead of failing.
contract LiarToken is MockToken {
    function transferFrom(address, address, uint256) public pure override returns (bool) { return false; }
}

/// A recipient that calls back into the contract when it receives coin.
contract Reenter {
    FortXPay pay;
    bytes data;
    bool public tried;
    bool public worked;

    constructor(FortXPay p) { pay = p; }
    function arm(bytes calldata d) external { data = d; }
    receive() external payable {
        tried = true;
        (worked,) = address(pay).call(data);
    }
}

contract NoCoin {} // refuses coin

/// Answers with a very long message, to make the sender of the transaction pay for copying it.
contract Bomb {
    receive() external payable {
        assembly { return(0, 1000000) }
    }
}

contract XPayTest is XPayBase {
    // ---------------------------------------------------------------- deposits and claims

    function test_depositThenClaim() public {
        uint256 id = _deposit(address(usdc), 5e6);
        assertEq(id, 1);
        assertEq(usdc.balanceOf(address(pay)), 5e6);
        FortXPay.Deposit memory d = pay.depositOf(id);
        assertEq(d.sender, bob);
        assertEq(d.xId, ALICE_X);
        assertEq(d.state, 1);
        _claim(id, ALICE_X, alice);
        assertEq(usdc.balanceOf(alice), 5e6);
        assertEq(usdc.balanceOf(address(pay)), 0);
        assertEq(pay.depositOf(id).state, 3);
    }

    function test_coinDepositThenClaim() public {
        uint256 id = _deposit(COIN, 0.01 ether);
        _claim(id, ALICE_X, alice);
        assertEq(alice.balance, 0.01 ether);
        assertEq(address(pay).balance, 0);
    }

    function test_claimTwice() public {
        uint256 id = _deposit(address(usdc), 5e6);
        _claim(id, ALICE_X, alice);
        uint256 dl = block.timestamp + 21 minutes;
        bytes memory s = _claimSig(ALICE_X, alice, dl);
        vm.expectRevert(FortXPay.NotWaiting.selector);
        pay.claim(_one(id), ALICE_X, alice, dl, s);
    }

    function test_theSameDepositTwiceInOneClaimPaysOnce() public {
        uint256 id = _deposit(address(usdc), 5e6);
        _deposit(address(usdc), 5e6);
        uint256[] memory ids = new uint256[](3);
        (ids[0], ids[1], ids[2]) = (id, id, id);
        uint256 dl = block.timestamp + 20 minutes;
        pay.claim(ids, ALICE_X, alice, dl, _claimSig(ALICE_X, alice, dl));
        assertEq(usdc.balanceOf(alice), 5e6);
    }

    function test_severalAtOnce_oneTakenBackDoesNotBlockTheOthers() public {
        uint256 a = _deposit(address(usdc), 5e6);
        uint256 b = _deposit(COIN, 0.01 ether);
        uint256 c = _deposit(address(usdc), 7e6);
        vm.prank(bob);
        pay.takeBack(a);
        uint256[] memory ids = new uint256[](4);
        (ids[0], ids[1], ids[2], ids[3]) = (a, b, c, 999);
        uint256 dl = block.timestamp + 20 minutes;
        pay.claim(ids, ALICE_X, alice, dl, _claimSig(ALICE_X, alice, dl));
        assertEq(usdc.balanceOf(alice), 7e6);
        assertEq(alice.balance, 0.01 ether);
    }

    function test_moneyForSomeoneElseCannotBeClaimed() public {
        uint256 id = _deposit(address(usdc), 5e6);
        uint256 dl = block.timestamp + 20 minutes;
        bytes memory s = _claimSig(3333, thief, dl); // the thief's own X account, honestly linked
        vm.expectRevert(FortXPay.NotWaiting.selector);
        pay.claim(_one(id), 3333, thief, dl, s);
        vm.expectRevert(FortXPay.BadSignature.selector); // and with the right account, the statement is not for him
        pay.claim(_one(id), ALICE_X, thief, dl, s);
    }

    function test_anyoneMaySendTheClaim_theMoneyOnlyGoesToTheWalletNamed() public {
        uint256 id = _deposit(address(usdc), 5e6);
        uint256 dl = block.timestamp + 20 minutes;
        bytes memory s = _claimSig(ALICE_X, alice, dl);
        vm.prank(thief);
        pay.claim(_one(id), ALICE_X, alice, dl, s);
        assertEq(usdc.balanceOf(alice), 5e6);
        assertEq(usdc.balanceOf(thief), 0);
    }

    function test_takeBack_firstHourAndAfterThirtyDays() public {
        uint256 id = _deposit(address(usdc), 5e6);
        skip(1 hours);
        uint256 id2 = _deposit(address(usdc), 6e6);
        vm.startPrank(bob);
        pay.takeBack(id);
        assertEq(usdc.balanceOf(bob), 10_000e6 - 6e6);
        skip(1 hours + 1);
        vm.expectRevert(FortXPay.TooEarly.selector);
        pay.takeBack(id2);
        skip(30 days - 1 hours - 2);
        vm.expectRevert(FortXPay.TooEarly.selector);
        pay.takeBack(id2);
        skip(1);
        pay.takeBack(id2);
        assertEq(usdc.balanceOf(bob), 10_000e6);
        vm.expectRevert(FortXPay.NotWaiting.selector);
        pay.takeBack(id2);
    }

    function test_onlyTheSenderTakesBack() public {
        uint256 id = _deposit(address(usdc), 5e6);
        skip(31 days);
        for (uint256 i; i < 4; i++) {
            vm.prank([owner, guard, thief, alice][i]);
            vm.expectRevert(FortXPay.NotAllowed.selector);
            pay.takeBack(id);
        }
        vm.prank(bob);
        vm.expectRevert(FortXPay.NotAllowed.selector); // a deposit that does not exist
        pay.takeBack(77);
    }

    function test_afterThirtyDaysTheRecipientCanStillClaimWhileTheMoneyIsThere() public {
        uint256 id = _deposit(address(usdc), 5e6);
        skip(200 days);
        _claim(id, ALICE_X, alice);
        assertEq(usdc.balanceOf(alice), 5e6);
    }

    function test_depositChecks() public {
        vm.startPrank(bob);
        vm.expectRevert(FortXPay.BadAmount.selector);
        pay.deposit(ALICE_X, address(usdc), 0, post);
        vm.expectRevert(FortXPay.BadAmount.selector);
        pay.deposit(ALICE_X, address(usdc), 200e6 + 1, post);
        vm.expectRevert(FortXPay.BadAmount.selector); // dust
        pay.deposit(ALICE_X, address(usdc), 99_999, post);
        vm.expectRevert(FortXPay.BadAccount.selector);
        pay.deposit(0, address(usdc), 5e6, post);
        vm.expectRevert(FortXPay.BadAmount.selector); // coin sent with a token
        pay.deposit{value: 1}(ALICE_X, address(usdc), 5e6, post);
        vm.expectRevert(FortXPay.BadAmount.selector);
        pay.deposit{value: 0.01 ether}(ALICE_X, COIN, 0.02 ether, post);
        MockToken other = new MockToken();
        vm.expectRevert(FortXPay.TokenOff.selector);
        pay.deposit(ALICE_X, address(other), 5e6, post);
        vm.stopPrank();
        (bool ok,) = address(pay).call{value: 1 ether}(""); // no way in for coin sent by mistake
        assertFalse(ok);
    }

    // ---------------------------------------------------------------- larger claims

    function test_largerClaimWaits24Hours() public {
        uint256 id = _deposit(address(usdc), 120e6);
        _claim(id, ALICE_X, alice);
        assertEq(usdc.balanceOf(alice), 0);
        assertEq(pay.depositOf(id).state, 2);
        skip(24 hours - 1);
        vm.expectRevert(FortXPay.TooEarly.selector);
        pay.finish(id);
        skip(1);
        vm.prank(bob); // too late for the sender
        vm.expectRevert(FortXPay.NotWaiting.selector);
        pay.takeBack(id);
        vm.prank(thief); // anyone may finish: it can only go to alice
        pay.finish(id);
        assertEq(usdc.balanceOf(alice), 120e6);
        vm.expectRevert(FortXPay.NotWaiting.selector);
        pay.finish(id);
    }

    function test_senderStopsALargerClaim() public {
        uint256 id = _deposit(address(usdc), 120e6);
        skip(5 days);
        _claim(id, ALICE_X, thief); // the X account was stolen
        vm.prank(bob);
        pay.takeBack(id);
        assertEq(usdc.balanceOf(bob), 10_000e6);
        skip(2 days);
        vm.expectRevert(FortXPay.NotWaiting.selector);
        pay.finish(id);
    }

    function test_theOwnerOfTheAccountTakesALargerClaimOverFromAThief() public {
        uint256 id = _deposit(address(usdc), 120e6);
        uint256 dl = block.timestamp + 20 minutes;
        bytes memory old = _claimSig(ALICE_X, thief, dl);
        pay.claim(_one(id), ALICE_X, thief, dl, old);
        skip(10 minutes);
        _claim(id, ALICE_X, alice); // alice got her X account back and linked it to her wallet
        assertEq(pay.depositOf(id).claimTo, alice);
        vm.expectRevert(FortXPay.NotWaiting.selector); // the thief's older statement, still valid, changes nothing
        pay.claim(_one(id), ALICE_X, thief, dl, old);
        skip(24 hours);
        pay.finish(id);
        assertEq(usdc.balanceOf(alice), 120e6);
    }

    function test_theSameStatementCannotRestartTheClock() public {
        uint256 id = _deposit(address(usdc), 120e6);
        uint256 dl = block.timestamp + 50 minutes;
        bytes memory s = _claimSig(ALICE_X, alice, dl);
        pay.claim(_one(id), ALICE_X, alice, dl, s);
        uint64 r = pay.depositOf(id).readyAt;
        skip(10 minutes);
        vm.expectRevert(FortXPay.NotWaiting.selector);
        pay.claim(_one(id), ALICE_X, alice, dl, s);
        assertEq(pay.depositOf(id).readyAt, r);
    }

    function test_claimThatIsDueCannotBeTakenOver() public {
        uint256 id = _deposit(address(usdc), 120e6);
        _claim(id, ALICE_X, alice);
        skip(24 hours);
        uint256 dl = block.timestamp + 20 minutes;
        bytes memory s = _claimSig(ALICE_X, thief, dl);
        vm.expectRevert(FortXPay.NotWaiting.selector);
        pay.claim(_one(id), ALICE_X, thief, dl, s);
        pay.finish(id);
        assertEq(usdc.balanceOf(alice), 120e6);
    }

    function test_dailyBudgetSlowsDownAStolenAttesterKey() public {
        // 20 deposits of 50 USDC: every one small enough to be paid at once
        uint256[] memory ids = new uint256[](20);
        for (uint256 i; i < 20; i++) ids[i] = _deposit(address(usdc), 50e6);
        uint256 dl = block.timestamp + 20 minutes;
        pay.claim(ids, ALICE_X, thief, dl, _claimSig(ALICE_X, thief, dl));
        assertEq(usdc.balanceOf(thief), 500e6); // the day's budget, not 1,000
        assertEq(pay.budgetLeft(address(usdc)), 0);
        vm.prank(bob); // the rest waits, and its sender can take it back
        pay.takeBack(ids[19]);
        skip(12 hours);
        assertEq(pay.budgetLeft(address(usdc)), 250e6);
        skip(12 hours);
        assertEq(pay.budgetLeft(address(usdc)), 500e6);
    }

    // ---------------------------------------------------------------- payments ordered by a post

    function test_autoPayment_fromWalletToWallet() public {
        _auto(address(usdc), 20e6, 50e6, 0);
        _pay(address(usdc), alice, 5e6);
        assertEq(usdc.balanceOf(alice), 5e6);
        assertEq(usdc.balanceOf(bob), 9_995e6);
        assertEq(usdc.balanceOf(address(pay)), 0);
    }

    function test_autoPayment_coinFromThePocket() public {
        _auto(COIN, 0.02 ether, 0.05 ether, 0.05 ether);
        assertEq(pay.pocket(bob), 0.05 ether);
        _pay(COIN, alice, 0.02 ether);
        assertEq(alice.balance, 0.02 ether);
        assertEq(pay.pocket(bob), 0.03 ether);
    }

    function test_autoPayment_toSomeoneWithoutAWallet() public {
        _auto(address(usdc), 20e6, 50e6, 0);
        uint256 id = _pay(address(usdc), address(0), 5e6);
        assertEq(id, 1);
        assertEq(pay.depositOf(1).sender, bob);
        assertEq(usdc.balanceOf(address(pay)), 5e6);
        _claim(1, ALICE_X, alice);
        assertEq(usdc.balanceOf(alice), 5e6);
        _auto(COIN, 0.02 ether, 0.05 ether, 0.05 ether);
        id = _pay(COIN, address(0), 0.01 ether);
        vm.prank(bob);
        pay.takeBack(id); // comes back to his wallet
        assertEq(bob.balance, 100 ether - 0.04 ether);
    }

    function test_nothingWithoutAutoOn() public {
        FortXPay.Order memory o = _order(address(usdc), alice, 5e6);
        bytes memory s = _orderSig(o);
        vm.expectRevert(FortXPay.AutoOff.selector); // bob's token permission alone is not enough
        pay.pay(o, s);
    }

    function test_limits() public {
        _auto(address(usdc), 20e6, 50e6, 0);
        FortXPay.Order memory o = _order(address(usdc), alice, 20e6 + 1);
        bytes memory s = _orderSig(o);
        vm.expectRevert(FortXPay.OverLimit.selector);
        pay.pay(o, s);
        _pay(address(usdc), alice, 20e6);
        _pay(address(usdc), alice, 20e6);
        o = _order(address(usdc), alice, 10e6 + 1);
        s = _orderSig(o);
        vm.expectRevert(FortXPay.OverLimit.selector);
        pay.pay(o, s);
        _pay(address(usdc), alice, 10e6);
        skip(24 hours - 1);
        o = _order(address(usdc), alice, 1e6);
        s = _orderSig(o);
        vm.expectRevert(FortXPay.OverLimit.selector);
        pay.pay(o, s);
        skip(1);
        _pay(address(usdc), alice, 20e6);
    }

    function test_onePaymentPerPost() public {
        _auto(address(usdc), 20e6, 50e6, 0);
        FortXPay.Order memory o = _order(address(usdc), alice, 5e6);
        bytes memory s = _orderSig(o);
        pay.pay(o, s);
        vm.expectRevert(FortXPay.PostDone.selector);
        pay.pay(o, s);
        o.amount = 6e6; // even with another statement
        s = _orderSig(o);
        vm.expectRevert(FortXPay.PostDone.selector);
        pay.pay(o, s);
    }

    function test_onlyPostsOfTheAccountNamed() public {
        _auto(address(usdc), 20e6, 50e6, 0);
        FortXPay.Order memory o = _order(address(usdc), alice, 5e6);
        o.fromX = 7777;
        bytes memory s = _orderSig(o);
        vm.expectRevert(FortXPay.AutoOff.selector);
        pay.pay(o, s);
        o.fromX = 0;
        s = _orderSig(o);
        vm.expectRevert(FortXPay.AutoOff.selector);
        pay.pay(o, s);
    }

    function test_stopIsImmediateAndGivesThePocketBack() public {
        _auto(address(usdc), 20e6, 50e6, 0);
        _auto(COIN, 0.02 ether, 0.05 ether, 0.05 ether);
        address[] memory t = new address[](2);
        (t[0], t[1]) = (address(usdc), COIN);
        vm.prank(bob);
        pay.stopAuto(t);
        assertEq(bob.balance, 100 ether);
        assertEq(pay.pocket(bob), 0);
        for (uint256 i; i < 2; i++) {
            FortXPay.Order memory o = _order(t[i], alice, i == 1 ? 0.001 ether : 5e6);
            bytes memory s = _orderSig(o);
            vm.expectRevert(FortXPay.AutoOff.selector);
            pay.pay(o, s);
        }
    }

    function test_autoEndsAtItsDate() public {
        _auto(address(usdc), 20e6, 50e6, 0);
        skip(30 days);
        _pay(address(usdc), alice, 1e6);
        skip(1);
        FortXPay.Order memory o = _order(address(usdc), alice, 1e6);
        bytes memory s = _orderSig(o);
        vm.expectRevert(FortXPay.AutoOff.selector);
        pay.pay(o, s);
    }

    function test_thePocketOfOthersIsSafe() public {
        _auto(COIN, 0.02 ether, 0.05 ether, 0.01 ether);
        address carol = makeAddr("carol");
        vm.deal(carol, 1 ether);
        vm.prank(carol);
        pay.setAuto{value: 0.5 ether}(COIN, 3333, 0.1 ether, 0.1 ether, uint64(block.timestamp + 1 days));
        FortXPay.Order memory o = _order(COIN, alice, 0.02 ether); // more than bob's pocket holds, less than the contract holds
        bytes memory s = _orderSig(o);
        vm.expectRevert(FortXPay.OverLimit.selector);
        pay.pay(o, s);
        vm.prank(bob);
        vm.expectRevert(FortXPay.BadAmount.selector);
        pay.takeOut(0.01 ether + 1);
        vm.prank(bob);
        pay.takeOut(0.01 ether);
        assertEq(bob.balance, 100 ether);
        vm.prank(carol);
        pay.takeOut(0.5 ether);
        assertEq(address(pay).balance, 0);
    }

    function test_autoChecks() public {
        vm.startPrank(bob);
        uint64 u = uint64(block.timestamp + 1 days);
        vm.expectRevert(FortXPay.BadAmount.selector);
        pay.setAuto(address(usdc), BOB_X, 0, 1, u);
        vm.expectRevert(FortXPay.BadAmount.selector);
        pay.setAuto(address(usdc), BOB_X, 10, 9, u);
        vm.expectRevert(FortXPay.BadAmount.selector);
        pay.setAuto(address(usdc), BOB_X, 200e6 + 1, 300e6, u);
        vm.expectRevert(FortXPay.BadAccount.selector);
        pay.setAuto(address(usdc), 0, 1, 1, u);
        vm.expectRevert(FortXPay.BadAccount.selector);
        pay.setAuto(address(usdc), BOB_X, 1, 1, uint64(block.timestamp));
        vm.expectRevert(FortXPay.BadAccount.selector);
        pay.setAuto(address(usdc), BOB_X, 1, 1, uint64(block.timestamp + 366 days + 1));
        vm.expectRevert(FortXPay.BadAmount.selector);
        pay.setAuto{value: 1}(address(usdc), BOB_X, 1, 1, u);
        vm.expectRevert(FortXPay.TokenOff.selector);
        pay.setAuto(address(0xdead), BOB_X, 1, 1, u);
    }

    function test_theContractAndTheTokenCannotBeTheRecipient() public {
        _auto(address(usdc), 20e6, 50e6, 0);
        address[2] memory bad = [address(pay), address(usdc)];
        for (uint256 i; i < 2; i++) {
            FortXPay.Order memory o = _order(address(usdc), bad[i], 5e6);
            bytes memory s = _orderSig(o);
            vm.expectRevert(FortXPay.BadAccount.selector);
            pay.pay(o, s);
        }
        uint256 id = _deposit(address(usdc), 5e6);
        uint256 dl = block.timestamp + 20 minutes;
        bytes memory c = _claimSig(ALICE_X, address(pay), dl);
        vm.expectRevert(FortXPay.BadAccount.selector);
        pay.claim(_one(id), ALICE_X, address(pay), dl, c);
    }

    function test_budgetIsSharedByEverybodysAutomaticPayments() public {
        // a stolen attester key empties people up to their limits, but never past the day's budget
        for (uint160 i = 1; i <= 10; i++) {
            address p = address(uint160(0x1000) + i);
            usdc.mint(p, 1000e6);
            vm.startPrank(p);
            usdc.approve(address(pay), 1000e6);
            pay.setAuto(address(usdc), 5000 + uint64(i), 100e6, 100e6, uint64(block.timestamp + 1 days));
            vm.stopPrank();
        }
        uint256 refused;
        for (uint160 i = 1; i <= 10; i++) {
            FortXPay.Order memory o = _order(address(usdc), thief, 100e6);
            o.from = address(uint160(0x1000) + i);
            o.fromX = 5000 + uint64(i);
            try pay.pay(o, _orderSig(o)) {} catch { refused++; }
        }
        assertEq(usdc.balanceOf(thief), 500e6);
        assertEq(refused, 5);
    }

    // ---------------------------------------------------------------- statements of the attester

    function test_statements_wrongKeyChainContractOrDate() public {
        uint256 id = _deposit(address(usdc), 5e6);
        uint256 dl = block.timestamp + 20 minutes;
        bytes32 h = _claimHash(ALICE_X, alice, dl);
        bytes[4] memory bad = [
            _sign(0xBAD, _domain(8453, address(pay)), h), // another key
            _sign(ATT, _domain(1, address(pay)), h), // made for Ethereum
            _sign(ATT, _domain(8453, address(0xbeef)), h), // made for another contract
            _sign(ATT, _domain(8453, address(pay)), _claimHash(ALICE_X, bob, dl)) // another wallet
        ];
        for (uint256 i; i < 4; i++) {
            vm.expectRevert(FortXPay.BadSignature.selector);
            pay.claim(_one(id), ALICE_X, alice, dl, bad[i]);
        }
        bytes memory good = _claimSig(ALICE_X, alice, dl);
        skip(20 minutes + 1);
        vm.expectRevert(FortXPay.BadSignature.selector); // too old
        pay.claim(_one(id), ALICE_X, alice, dl, good);
        uint256 far = block.timestamp + 1 hours + 1;
        good = _claimSig(ALICE_X, alice, far);
        vm.expectRevert(FortXPay.BadSignature.selector); // a statement may not live longer than an hour
        pay.claim(_one(id), ALICE_X, alice, far, good);
    }

    function test_statements_otherFormOfTheSameSignature() public {
        uint256 id = _deposit(address(usdc), 5e6);
        uint256 dl = block.timestamp + 20 minutes;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ATT, keccak256(abi.encodePacked("\x19\x01", _domain(8453, address(pay)), _claimHash(ALICE_X, alice, dl))));
        bytes32 s2 = bytes32(0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141 - uint256(s));
        vm.expectRevert(FortXPay.BadSignature.selector);
        pay.claim(_one(id), ALICE_X, alice, dl, abi.encodePacked(r, s2, v == 27 ? uint8(28) : uint8(27)));
        vm.expectRevert(FortXPay.BadSignature.selector);
        pay.claim(_one(id), ALICE_X, alice, dl, abi.encodePacked(r, s));
        vm.expectRevert(FortXPay.BadSignature.selector);
        pay.claim(_one(id), ALICE_X, alice, dl, abi.encodePacked(r, s, uint8(0)));
        vm.expectRevert(FortXPay.BadSignature.selector);
        pay.claim(_one(id), ALICE_X, alice, dl, "");
    }

    function test_aClaimStatementIsNotAPaymentOrder() public {
        _auto(address(usdc), 20e6, 50e6, 0);
        FortXPay.Order memory o = _order(address(usdc), alice, 5e6);
        bytes memory s = _claimSig(ALICE_X, alice, o.deadline);
        vm.expectRevert(FortXPay.BadSignature.selector);
        pay.pay(o, s);
    }

    function test_everyFieldOfAnOrderIsSigned() public {
        _auto(address(usdc), 20e6, 50e6, 0);
        FortXPay.Order memory o = _order(address(usdc), alice, 5e6);
        bytes memory s = _orderSig(o);
        for (uint256 i; i < 8; i++) {
            FortXPay.Order memory x = FortXPay.Order(o.from, o.fromX, o.to, o.toX, o.token, o.amount, o.post, o.deadline);
            if (i == 0) x.from = alice;
            if (i == 1) x.fromX = 5;
            if (i == 2) x.to = thief;
            if (i == 3) x.toX = 5;
            if (i == 4) x.token = COIN;
            if (i == 5) x.amount = 6e6;
            if (i == 6) x.post = 5;
            if (i == 7) x.deadline += 1;
            vm.expectRevert(FortXPay.BadSignature.selector);
            pay.pay(x, s);
        }
        pay.pay(o, s);
    }

    function test_afterAChainSplitStatementsOfTheOtherChainAreRefused() public {
        uint256 id = _deposit(address(usdc), 5e6);
        uint256 dl = block.timestamp + 20 minutes;
        bytes memory s = _claimSig(ALICE_X, alice, dl);
        vm.chainId(84530);
        vm.expectRevert(FortXPay.BadSignature.selector);
        pay.claim(_one(id), ALICE_X, alice, dl, s);
        assertEq(pay.domainSeparator(), _domain(84530, address(pay)));
        _claim(id, ALICE_X, alice);
    }

    // ---------------------------------------------------------------- owner and guard

    function test_pauseStopsEverythingExceptTheWayBack() public {
        uint256 small = _deposit(address(usdc), 5e6);
        uint256 big = _deposit(address(usdc), 120e6);
        _auto(COIN, 0.02 ether, 0.05 ether, 0.05 ether);
        _claim(big, ALICE_X, thief);
        skip(2 days); // the thief's claim is even due
        vm.prank(guard);
        pay.pause();
        uint256 dl = block.timestamp + 20 minutes;
        bytes memory s = _claimSig(ALICE_X, thief, dl);
        vm.expectRevert(FortXPay.Closed.selector);
        pay.claim(_one(small), ALICE_X, thief, dl, s);
        vm.expectRevert(FortXPay.Closed.selector);
        pay.finish(big);
        FortXPay.Order memory o = _order(COIN, thief, 0.01 ether);
        s = _orderSig(o);
        vm.expectRevert(FortXPay.Closed.selector);
        pay.pay(o, s);
        vm.startPrank(bob);
        vm.expectRevert(FortXPay.Closed.selector);
        pay.deposit(ALICE_X, address(usdc), 5e6, post);
        vm.expectRevert(FortXPay.Closed.selector);
        pay.fill{value: 1}();
        vm.expectRevert(FortXPay.Closed.selector);
        pay.setAuto(address(usdc), BOB_X, 1, 1, uint64(block.timestamp + 1));
        pay.takeBack(small);
        pay.takeBack(big);
        pay.takeOut(0.01 ether);
        vm.stopPrank();
        _stop(bob, COIN);
        assertEq(usdc.balanceOf(bob), 10_000e6);
        assertEq(bob.balance, 100 ether);
        vm.prank(guard);
        vm.expectRevert(FortXPay.NotAllowed.selector); // the guard can only pause
        pay.unpause();
        vm.prank(owner);
        pay.unpause();
        _deposit(address(usdc), 5e6);
    }

    function test_droppingTheAttesterVoidsItsClaims() public {
        uint256 big = _deposit(address(usdc), 120e6);
        _claim(big, ALICE_X, thief);
        skip(1 days);
        vm.startPrank(owner);
        pay.dropAttester();
        uint256 newKey = 0x4E3;
        pay.proposeAttester(vm.addr(newKey));
        skip(48 hours - 1);
        vm.expectRevert(FortXPay.TooEarly.selector);
        pay.acceptAttester();
        skip(1);
        pay.acceptAttester();
        vm.stopPrank();
        assertEq(pay.depositOf(big).state, 1); // waits again
        vm.expectRevert(FortXPay.NotWaiting.selector);
        pay.finish(big);
        uint256 dl = block.timestamp + 20 minutes;
        bytes memory old = _claimSig(ALICE_X, thief, dl);
        vm.expectRevert(FortXPay.BadSignature.selector);
        pay.claim(_one(big), ALICE_X, thief, dl, old);
        pay.claim(_one(big), ALICE_X, alice, dl, _sign(newKey, _domain(8453, address(pay)), _claimHash(ALICE_X, alice, dl)));
        skip(24 hours);
        pay.finish(big);
        assertEq(usdc.balanceOf(alice), 120e6);
    }

    function test_whileTheAttesterIsBeingReplacedEverySenderCanLeave() public {
        uint256 id = _deposit(address(usdc), 5e6);
        skip(5 days);
        vm.prank(owner);
        pay.proposeAttester(thief); // the worst case: the owner's key was stolen
        vm.prank(bob);
        pay.takeBack(id);
        assertEq(usdc.balanceOf(bob), 10_000e6);
        id = _deposit(address(usdc), 5e6);
        vm.prank(owner);
        pay.proposeAttester(address(0));
        skip(2 hours);
        vm.prank(bob);
        vm.expectRevert(FortXPay.TooEarly.selector);
        pay.takeBack(id);
        vm.prank(owner);
        vm.expectRevert(FortXPay.BadAccount.selector);
        pay.acceptAttester();
    }

    function test_ownerFunctionsAreOnlyForTheOwner() public {
        address[] memory t = new address[](0);
        FortXPay.Cap[] memory c = new FortXPay.Cap[](0);
        address[4] memory who = [bob, guard, relayer, vm.addr(ATT)];
        for (uint256 i; i < 4; i++) {
            vm.startPrank(who[i]);
            vm.expectRevert(FortXPay.NotAllowed.selector);
            pay.setCaps(t, c);
            vm.expectRevert(FortXPay.NotAllowed.selector);
            pay.unpause();
            vm.expectRevert(FortXPay.NotAllowed.selector);
            pay.setGuard(who[i]);
            vm.expectRevert(FortXPay.NotAllowed.selector);
            pay.dropAttester();
            vm.expectRevert(FortXPay.NotAllowed.selector);
            pay.proposeAttester(who[i]);
            vm.expectRevert(FortXPay.NotAllowed.selector);
            pay.acceptAttester();
            vm.expectRevert(FortXPay.NotAllowed.selector);
            pay.proposeOwner(who[i]);
            vm.expectRevert(FortXPay.NotAllowed.selector);
            pay.acceptOwner();
            if (who[i] != guard) {
                vm.expectRevert(FortXPay.NotAllowed.selector);
                pay.pause();
            }
            vm.stopPrank();
        }
    }

    function test_ownerChangesInTwoSteps() public {
        vm.prank(owner);
        pay.proposeOwner(alice);
        assertEq(pay.owner(), owner);
        vm.prank(alice);
        pay.acceptOwner();
        assertEq(pay.owner(), alice);
        vm.prank(owner);
        vm.expectRevert(FortXPay.NotAllowed.selector);
        pay.setGuard(owner);
        vm.prank(alice);
        vm.expectRevert(FortXPay.NotAllowed.selector); // the proposal was used up
        pay.acceptOwner();
    }

    function test_capChecks() public {
        address[] memory t = new address[](1);
        FortXPay.Cap[] memory c = new FortXPay.Cap[](1);
        vm.startPrank(owner);
        c[0] = FortXPay.Cap(true, 1, 10, 11, 100);
        vm.expectRevert(FortXPay.BadAmount.selector);
        pay.setCaps(t, c);
        c[0] = FortXPay.Cap(true, 1, 10, 5, 9);
        vm.expectRevert(FortXPay.BadAmount.selector);
        pay.setCaps(t, c);
        c[0] = FortXPay.Cap(true, 11, 10, 5, 100);
        vm.expectRevert(FortXPay.BadAmount.selector);
        pay.setCaps(t, c);
        c[0] = FortXPay.Cap(true, 1, 10, 5, 100);
        t[0] = address(0xbeef); // not a contract
        vm.expectRevert(FortXPay.BadToken.selector);
        pay.setCaps(t, c);
        vm.expectRevert(FortXPay.BadAmount.selector);
        pay.setCaps(t, new FortXPay.Cap[](2));
    }

    function test_aTokenSwitchedOffStillPaysWhatItOwes() public {
        uint256 a = _deposit(address(usdc), 5e6);
        uint256 b = _deposit(address(usdc), 6e6);
        address[] memory t = new address[](1);
        t[0] = address(usdc);
        FortXPay.Cap[] memory c = new FortXPay.Cap[](1); // all zero: off
        vm.prank(owner);
        pay.setCaps(t, c);
        vm.prank(bob);
        vm.expectRevert(FortXPay.TokenOff.selector);
        pay.deposit(ALICE_X, address(usdc), 5e6, post);
        _claim(a, ALICE_X, alice); // no budget left for "at once": 24 hours
        skip(24 hours);
        pay.finish(a);
        assertEq(usdc.balanceOf(alice), 5e6);
        skip(30 days);
        vm.prank(bob);
        pay.takeBack(b);
        assertEq(usdc.balanceOf(address(pay)), 0);
    }

    function test_constructorRefusesNobody() public {
        vm.expectRevert(FortXPay.BadAccount.selector);
        new FortXPay(address(0), alice, guard);
        vm.expectRevert(FortXPay.BadAccount.selector);
        new FortXPay(alice, address(0), guard);
    }

    // ---------------------------------------------------------------- unusual tokens and recipients

    function test_tokenThatAnswersNothing() public {
        SilentToken t = new SilentToken();
        _caps(address(t), 1, 200e6, 50e6, 500e6);
        t.mint(bob, 100e6);
        vm.startPrank(bob);
        t.approve(address(pay), type(uint256).max);
        uint256 id = pay.deposit(ALICE_X, address(t), 5e6, post);
        pay.setAuto(address(t), BOB_X, 10e6, 10e6, uint64(block.timestamp + 1 days));
        vm.stopPrank();
        _claim(id, ALICE_X, alice);
        _pay(address(t), alice, 6e6);
        assertEq(t.balanceOf(alice), 11e6);
    }

    function test_tokensThatTaxOrLieAreRefused() public {
        TaxToken tax = new TaxToken();
        LiarToken liar = new LiarToken();
        address[2] memory l = [address(tax), address(liar)];
        for (uint256 i; i < 2; i++) {
            _caps(l[i], 1, 200e6, 50e6, 500e6);
            MockToken(l[i]).mint(bob, 100e6);
            vm.startPrank(bob);
            MockToken(l[i]).approve(address(pay), type(uint256).max);
            vm.expectRevert(i == 0 ? FortXPay.BadToken.selector : FortXPay.TransferFailed.selector);
            pay.deposit(ALICE_X, l[i], 5e6, post);
            vm.stopPrank();
        }
    }

    function test_reentrancy() public {
        Reenter r = new Reenter(pay);
        uint256 a = _deposit(COIN, 0.01 ether);
        uint256 b = _deposit(COIN, 0.02 ether);
        uint256 dl = block.timestamp + 20 minutes;
        bytes memory s = _claimSig(ALICE_X, address(r), dl);
        r.arm(abi.encodeCall(FortXPay.claim, (_one(b), ALICE_X, address(r), dl, s)));
        pay.claim(_one(a), ALICE_X, address(r), dl, s);
        assertTrue(r.tried());
        assertFalse(r.worked());
        assertEq(address(r).balance, 0.01 ether);
        assertEq(pay.depositOf(b).state, 1);
        // the same with the pocket
        vm.deal(address(r), 1 ether);
        vm.prank(address(r));
        pay.setAuto{value: 0.1 ether}(COIN, 3333, 0.05 ether, 0.1 ether, uint64(block.timestamp + 1 days));
        r.arm(abi.encodeCall(FortXPay.takeOut, (0.05 ether)));
        vm.prank(address(r));
        pay.takeOut(0.05 ether);
        assertFalse(r.worked());
        assertEq(pay.pocket(address(r)), 0.05 ether);
    }

    function test_recipientThatRefusesCoin_losesNothing() public {
        address n = address(new NoCoin());
        uint256 id = _deposit(COIN, 0.01 ether);
        uint256 dl = block.timestamp + 20 minutes;
        bytes memory s = _claimSig(ALICE_X, n, dl);
        vm.expectRevert(FortXPay.TransferFailed.selector);
        pay.claim(_one(id), ALICE_X, n, dl, s);
        _claim(id, ALICE_X, alice);
        assertEq(alice.balance, 0.01 ether);
    }

    function test_aLongAnswerIsNotCopied() public {
        address b = address(new Bomb());
        uint256 id = _deposit(COIN, 0.01 ether);
        uint256 dl = block.timestamp + 20 minutes;
        bytes memory s = _claimSig(ALICE_X, b, dl);
        pay.claim(_one(id), ALICE_X, b, dl, s);
        assertEq(b.balance, 0.01 ether);
    }

    function test_notEnoughMoneyOrPermission() public {
        _auto(address(usdc), 100e6, 200e6, 0);
        vm.prank(bob);
        usdc.approve(address(pay), 30e6); // "at most 30 in total"
        _pay(address(usdc), alice, 20e6);
        FortXPay.Order memory o = _order(address(usdc), alice, 20e6);
        bytes memory s = _orderSig(o);
        vm.expectRevert(FortXPay.TransferFailed.selector);
        pay.pay(o, s);
        assertFalse(pay.postDone(o.post)); // refused: this post can still be paid by hand, or later
    }

    // ---------------------------------------------------------------- any amount, any time

    function testFuzz_depositClaimOrBack(uint256 amount, uint32 wait, bool back) public {
        amount = bound(amount, 100_000, 200e6);
        uint256 id = _deposit(address(usdc), amount);
        skip(wait);
        if (back) {
            vm.prank(bob);
            if (wait > 1 hours && wait < 30 days) vm.expectRevert(FortXPay.TooEarly.selector);
            pay.takeBack(id);
        } else {
            _claim(id, ALICE_X, alice);
            if (amount > 50e6) {
                assertEq(usdc.balanceOf(alice), 0);
                skip(24 hours);
                pay.finish(id);
            }
            assertEq(usdc.balanceOf(alice), amount);
        }
        assertEq(usdc.balanceOf(alice) + usdc.balanceOf(bob) + usdc.balanceOf(address(pay)), 10_000e6);
    }

    function testFuzz_autoNeverPassesTheLimits(uint128 each, uint128 daily, uint256[12] memory amounts, uint32[12] memory waits) public {
        each = uint128(bound(each, 1, 200e6));
        daily = uint128(bound(daily, each, 1000e6));
        _auto(address(usdc), each, daily, 0);
        uint256 since = block.timestamp;
        uint256 inWindow;
        for (uint256 i; i < 12; i++) {
            skip(waits[i] % 15 hours);
            uint256 a = bound(amounts[i], 1, 250e6);
            if (block.timestamp >= since + 1 days) (since, inWindow) = (block.timestamp, 0);
            uint256 before = usdc.balanceOf(alice);
            FortXPay.Order memory o = _order(address(usdc), alice, a);
            try pay.pay(o, _orderSig(o)) {
                assertLe(a, each);
                inWindow += a;
                assertLe(inWindow, daily);
                assertEq(usdc.balanceOf(alice), before + a);
            } catch {
                assertEq(usdc.balanceOf(alice), before);
                if (inWindow == 0) since = _since();
            }
        }
    }

    function _since() internal view returns (uint256 s) {
        (,,, s,,) = pay.autos(bob, address(usdc));
    }

    function testFuzz_randomSignaturesAreRefused(bytes32 r, bytes32 s, uint8 v, uint64 xId) public {
        uint256 id = _deposit(address(usdc), 5e6);
        vm.expectRevert(FortXPay.BadSignature.selector);
        pay.claim(_one(id), xId, thief, block.timestamp + 5 minutes, abi.encodePacked(r, s, v));
    }
}

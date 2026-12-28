// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {FortPocket, FortPockets} from "../src/FortPocket.sol";
import {MockToken} from "./MockToken.sol";

/// answers nothing on transfer, as USDT does on Ethereum
contract QuietToken {
    mapping(address => uint256) public balanceOf;
    function mint(address to, uint256 n) external { balanceOf[to] += n; }
    function transfer(address to, uint256 n) external { balanceOf[msg.sender] -= n; balanceOf[to] += n; }
}

/// says "false" instead of failing
contract LyingToken {
    mapping(address => uint256) public balanceOf;
    function mint(address to, uint256 n) external { balanceOf[to] += n; }
    function transfer(address, uint256) external pure returns (bool) { return false; }
    function transferFrom(address, address, uint256) external pure returns (bool) { return false; }
}

/// keeps 1 % of each transfer
contract TaxedToken {
    mapping(address => uint256) public balanceOf;
    function mint(address to, uint256 n) external { balanceOf[to] += n; }
    function transfer(address to, uint256 n) external returns (bool) { balanceOf[msg.sender] -= n; balanceOf[to] += n - n / 100; return true; }
}

/// a wallet of the list that is a contract, and tries again while it is being paid
contract Greedy {
    FortPocket public p; bytes public again; bool public tried; bool public worked;
    function aim(FortPocket p_, bytes calldata again_) external { p = p_; again = again_; }
    function go(uint256 n) external { p.take(n); }
    function back(uint256 n) external { p.takeBack(n); }
    receive() external payable { if (!tried) { tried = true; (worked,) = address(p).call(again); } }
}

/// says nothing, and needs no approval
contract QuietPay is QuietToken { function transferFrom(address from, address to, uint256 n) external { balanceOf[from] -= n; balanceOf[to] += n; } }

contract TaxedPay is MockToken { function transferFrom(address from, address to, uint256 n) public override returns (bool) { super.transferFrom(from, to, n); balanceOf[to] -= n / 100; return true; } }

/// a token that opens another pocket while it is being paid with, and tries to have it filled by the person who pays
contract Caller {
    FortPockets shop; address usd; address[] who; uint128[] most; bool public tried; bool public worked;
    constructor(FortPockets s, address u, address[] memory w, uint128[] memory m) { (shop, usd, who, most) = (s, u, w, m); }
    function transferFrom(address, address, uint256) external returns (bool) {
        tried = true; try shop.openPaid(usd, 0, 1, who, most, 0, 50e6, FortPockets.Price(usd, 4e6, address(this))) { worked = true; } catch {} return true;
    }
}

contract Refuses { function go(FortPocket p, uint256 n) external { p.take(n); } }

contract Forcer { constructor(address payable to) payable { selfdestruct(to); } }

contract PocketTest is Test {
    FortPockets shop; MockToken usd; address constant COIN = address(0);
    address paul = makeAddr("paul"); address relay = makeAddr("relay"); address purse = makeAddr("purse"); address eve = makeAddr("eve");
    uint256[] keys; address[] who; uint128[] most;
    bytes32 constant TAKE = keccak256("Take(address wallet,uint256 amount,uint256 fee,address feeTo,uint256 count,uint256 deadline)");

    function setUp() public {
        vm.warp(1_800_000_000); shop = new FortPockets(); usd = new MockToken(); vm.deal(paul, 100 ether);
        for (uint256 i; i < 5; i++) { (address a, uint256 k) = makeAddrAndKey(string.concat("wallet", vm.toString(i))); keys.push(k); who.push(a); most.push(uint128(10 + i)); }
    }

    function open(address token, uint256 coin, uint64 from, uint128 fee, uint128 unit) internal returns (FortPocket p) {
        uint128[] memory m = new uint128[](5); for (uint256 i; i < 5; i++) m[i] = most[i] * unit;
        vm.prank(paul); p = FortPocket(payable(shop.open{value: coin}(token, from, fee, who, m, bytes32(uint256(1)))));
    }
    function coinPocket() internal returns (FortPocket) { return open(COIN, 10 ether, 0, 0.01 ether, 0.1 ether); } // 1, 1.1, 1.2, 1.3, 1.4 ether
    function usdPocket(uint256 n) internal returns (FortPocket p) { p = open(address(usd), 0, 0, 2e6, 1e6); usd.mint(address(p), n); } // 10 to 14 dollars
    function sign(FortPocket p, uint256 key, address w, uint256 amount, uint256 fee, address feeTo, uint256 count, uint256 end) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, keccak256(abi.encodePacked("\x19\x01", p.domainSeparator(), keccak256(abi.encode(TAKE, w, amount, fee, feeTo, count, end))))); return abi.encodePacked(r, s, v);
    }
    function got(FortPocket p, uint256 i) internal view returns (uint128 taken, uint128 fees, uint64 count) { (, taken, fees, count) = p.wallets(who[i]); }

    // ---------------------------------------------------------------- opening

    function test_open_writes_the_rules_for_good() public {
        FortPocket p = open(COIN, 10 ether, uint64(block.timestamp + 30 days), 0.01 ether, 0.1 ether);
        assertEq(p.owner(), paul); assertEq(p.token(), COIN); assertEq(p.backFrom(), block.timestamp + 30 days); assertEq(p.feeMost(), 0.01 ether); assertEq(p.held(), 10 ether); assertTrue(shop.made(address(p)));
        FortPocket.Wallet[] memory l = p.walletsOf(who); for (uint256 i; i < 5; i++) { assertEq(l[i].most, uint256(most[i]) * 0.1 ether); assertEq(l[i].taken, 0); } assertEq(address(shop).balance, 0);
    }

    function test_open_tells_everything_in_one_event() public {
        uint128[] memory m = new uint128[](5); for (uint256 i; i < 5; i++) m[i] = most[i]; vm.recordLogs(); vm.prank(paul); address p = shop.open(address(usd), 7, 9, who, m, 0);
        Vm.Log[] memory logs = vm.getRecordedLogs(); assertEq(logs.length, 1); assertEq(logs[0].topics[1], bytes32(uint256(uint160(p)))); assertEq(logs[0].topics[2], bytes32(uint256(uint160(paul)))); assertEq(logs[0].topics[3], bytes32(uint256(uint160(address(usd)))));
        (uint256 amount, uint64 from, uint128 fee, address[] memory a, uint128[] memory b) = abi.decode(logs[0].data, (uint256, uint64, uint128, address[], uint128[])); assertEq(amount, 0); assertEq(from, 7); assertEq(fee, 9); assertEq(a.length, 5); assertEq(a[4], who[4]); assertEq(b[4], most[4]);
    }

    function test_the_same_pocket_is_not_opened_twice_by_mistake() public {
        coinPocket(); uint128[] memory m = new uint128[](5); for (uint256 i; i < 5; i++) m[i] = most[i] * 0.1 ether;
        vm.prank(paul); vm.expectRevert(); shop.open{value: 10 ether}(COIN, 0, 0.01 ether, who, m, bytes32(uint256(1)));
        vm.prank(paul); address second = shop.open{value: 1 ether}(COIN, 0, 0.01 ether, who, m, bytes32(uint256(2))); assertTrue(shop.made(second));
        vm.deal(eve, 1 ether); vm.prank(eve); address hers = shop.open(COIN, 0, 0.01 ether, who, m, bytes32(uint256(1))); assertEq(FortPocket(payable(hers)).owner(), eve); // nobody can take the place of somebody else's pocket
    }

    function test_open_refuses_a_bad_list() public {
        address[] memory a = new address[](2); uint128[] memory m = new uint128[](2); a[0] = who[0]; m[0] = 1; m[1] = 1; vm.startPrank(paul); bytes4 bad = FortPocket.BadList.selector;
        a[1] = address(0); vm.expectRevert(bad); shop.open(COIN, 0, 0, a, m, 0); a[1] = who[0]; vm.expectRevert(bad); shop.open(COIN, 0, 0, a, m, 0); a[1] = who[1]; m[1] = 0; vm.expectRevert(bad); shop.open(COIN, 0, 0, a, m, 0);
        m[1] = 1; a[1] = address(usd); vm.expectRevert(bad); shop.open(address(usd), 0, 0, a, m, 0); vm.expectRevert(bad); shop.open(COIN, 0, 0, a, new uint128[](3), 0); vm.expectRevert(bad); shop.open(COIN, 0, 0, new address[](0), new uint128[](0), 0); vm.stopPrank();
    }

    function test_open_refuses_other_mistakes() public {
        address[] memory a = new address[](1); uint128[] memory m = new uint128[](1); a[0] = who[0]; m[0] = 1; vm.startPrank(paul);
        vm.expectRevert(FortPockets.BadToken.selector); shop.open(eve, 0, 0, a, m, 0); vm.expectRevert(FortPocket.WrongMoney.selector); shop.open{value: 1}(address(usd), 0, 0, a, m, 0); vm.expectRevert(FortPocket.BadDate.selector); shop.open(COIN, uint64(block.timestamp + 3000 days), 0, a, m, 0); vm.stopPrank();
    }

    function test_two_hundred_wallets_and_not_one_more() public {
        address[] memory a = new address[](200); uint128[] memory m = new uint128[](200); for (uint256 i; i < 200; i++) { a[i] = address(uint160(0x1000 + i)); m[i] = 1 ether; }
        vm.prank(paul); uint256 g = gasleft(); shop.open{value: 1 ether}(COIN, 0, 0, a, m, 0); g -= gasleft(); assertLt(g, 9_000_000); emit log_named_uint("gas for 200 wallets", g);
        address[] memory b = new address[](201); uint128[] memory n = new uint128[](201); for (uint256 i; i < 201; i++) { b[i] = address(uint160(0x1000 + i)); n[i] = 1; } vm.prank(paul); vm.expectRevert(FortPocket.BadList.selector); shop.open(COIN, 0, 0, b, n, 0);
    }

    // ---------------------------------------------------------------- a wallet comes by itself

    function test_take_in_several_times_up_to_the_maximum() public {
        FortPocket p = coinPocket(); vm.startPrank(who[0]); p.take(0.4 ether); p.take(0.6 ether); assertEq(who[0].balance, 1 ether); vm.expectRevert(FortPocket.OverMaximum.selector); p.take(1); vm.expectRevert(FortPocket.BadAmount.selector); p.take(0); vm.stopPrank();
        vm.prank(eve); vm.expectRevert(FortPocket.NotOnTheList.selector); p.take(1); vm.prank(paul); vm.expectRevert(FortPocket.NotOnTheList.selector); p.take(1); assertEq(p.held(), 9 ether);
    }

    function test_take_never_more_than_the_maximum_at_once() public { FortPocket p = coinPocket(); vm.prank(who[0]); vm.expectRevert(FortPocket.OverMaximum.selector); p.take(1 ether + 1); vm.prank(who[0]); vm.expectRevert(FortPocket.OverMaximum.selector); p.take(type(uint256).max); }

    function test_first_come_first_served() public {
        FortPocket p = usdPocket(25e6); vm.prank(who[4]); p.take(14e6); vm.prank(who[3]); vm.expectRevert(FortPocket.TransferFailed.selector); p.take(13e6); vm.prank(who[3]); p.take(11e6); assertEq(p.held(), 0); (uint128 taken,,) = got(p, 3); assertEq(taken, 11e6);
        usd.mint(address(p), 5e6); vm.prank(who[3]); p.take(2e6); assertEq(usd.balanceOf(who[3]), 13e6); // more money can be added at any time
    }

    // ---------------------------------------------------------------- a signed request: the pocket pays the network fee

    function test_the_pocket_pays_the_fee() public {
        FortPocket p = coinPocket(); bytes memory s = sign(p, keys[0], who[0], 0.7 ether, 0.002 ether, purse, 0, block.timestamp + 600); vm.expectEmit(); emit FortPocket.Taken(who[0], 0.7 ether, 0.002 ether, purse); vm.prank(relay); p.takeFor(who[0], 0.7 ether, 0.002 ether, purse, block.timestamp + 600, s);
        assertEq(who[0].balance, 0.7 ether); assertEq(purse.balance, 0.002 ether); assertEq(p.held(), 10 ether - 0.702 ether); (uint128 taken, uint128 fees, uint64 count) = got(p, 0); assertEq(taken, 0.7 ether); assertEq(fees, 0.002 ether); assertEq(count, 1); // the wallet lost nothing: the fee is not in its maximum
        FortPocket u = usdPocket(100e6); s = sign(u, keys[1], who[1], 11e6, 0.05e6, purse, 0, block.timestamp + 600); vm.prank(eve); u.takeFor(who[1], 11e6, 0.05e6, purse, block.timestamp + 600, s); assertEq(usd.balanceOf(who[1]), 11e6); assertEq(usd.balanceOf(purse), 0.05e6); assertEq(usd.balanceOf(eve), 0);
    }

    function test_a_request_works_once() public {
        FortPocket p = coinPocket(); bytes memory s = sign(p, keys[0], who[0], 0.1 ether, 0.001 ether, purse, 0, block.timestamp + 600); p.takeFor(who[0], 0.1 ether, 0.001 ether, purse, block.timestamp + 600, s); vm.expectRevert(FortPocket.BadSignature.selector); p.takeFor(who[0], 0.1 ether, 0.001 ether, purse, block.timestamp + 600, s);
        s = sign(p, keys[0], who[0], 0.1 ether, 0.001 ether, purse, 1, block.timestamp + 600); p.takeFor(who[0], 0.1 ether, 0.001 ether, purse, block.timestamp + 600, s); assertEq(who[0].balance, 0.2 ether);
    }

    function test_nothing_can_be_changed_in_a_request() public {
        FortPocket p = coinPocket(); uint256 end = block.timestamp + 600; bytes memory s = sign(p, keys[0], who[0], 0.1 ether, 0.001 ether, purse, 0, end); bytes4 bad = FortPocket.BadSignature.selector; vm.startPrank(eve);
        vm.expectRevert(bad); p.takeFor(who[1], 0.1 ether, 0.001 ether, purse, end, s); vm.expectRevert(bad); p.takeFor(who[0], 0.2 ether, 0.001 ether, purse, end, s); vm.expectRevert(bad); p.takeFor(who[0], 0.1 ether, 0.01 ether, purse, end, s); vm.expectRevert(bad); p.takeFor(who[0], 0.1 ether, 0.001 ether, eve, end, s); vm.expectRevert(bad); p.takeFor(who[0], 0.1 ether, 0.001 ether, purse, end + 1, s);
        vm.expectRevert(FortPocket.NotOnTheList.selector); p.takeFor(eve, 0.1 ether, 0.001 ether, purse, end, s); vm.expectRevert(FortPocket.NotOnTheList.selector); p.takeFor(address(0), 1, 0, purse, end, new bytes(65)); vm.expectRevert(bad); p.takeFor(who[0], 0.1 ether, 0.001 ether, purse, end, ""); vm.expectRevert(bad); p.takeFor(who[0], 0.1 ether, 0.001 ether, purse, end, new bytes(65)); vm.stopPrank();
        vm.warp(end + 1); vm.expectRevert(FortPocket.TooLate.selector); p.takeFor(who[0], 0.1 ether, 0.001 ether, purse, end, s);
    }

    function test_a_request_is_for_one_pocket_and_one_network() public {
        FortPocket p = coinPocket(); uint256 end = block.timestamp + 600; uint128[] memory m = new uint128[](5); for (uint256 i; i < 5; i++) m[i] = most[i] * 0.1 ether; vm.prank(paul); FortPocket q = FortPocket(payable(shop.open{value: 5 ether}(COIN, 0, 0.01 ether, who, m, bytes32(uint256(9))))); bytes memory s = sign(p, keys[0], who[0], 0.1 ether, 0, purse, 0, end);
        vm.expectRevert(FortPocket.BadSignature.selector); q.takeFor(who[0], 0.1 ether, 0, purse, end, s); bytes32 here = p.domainSeparator(); vm.chainId(777); assertTrue(p.domainSeparator() != here); vm.expectRevert(FortPocket.BadSignature.selector); p.takeFor(who[0], 0.1 ether, 0, purse, end, s);
    }

    function test_the_other_half_of_s_is_refused() public {
        FortPocket p = coinPocket(); uint256 end = block.timestamp + 600; bytes memory s = sign(p, keys[0], who[0], 0.1 ether, 0, purse, 0, end); (bytes32 r, bytes32 a, uint8 v) = (bytes32(0), bytes32(0), 0); assembly { r := mload(add(s, 32)) a := mload(add(s, 64)) v := byte(0, mload(add(s, 96))) }
        bytes memory twin = abi.encodePacked(r, bytes32(0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141 - uint256(a)), v == 27 ? uint8(28) : uint8(27)); vm.expectRevert(FortPocket.BadSignature.selector); p.takeFor(who[0], 0.1 ether, 0, purse, end, twin); p.takeFor(who[0], 0.1 ether, 0, purse, end, s);
    }

    function test_all_the_fees_of_a_wallet_stay_below_the_limit() public {
        FortPocket p = coinPocket(); uint256 end = block.timestamp + 600; for (uint256 n; n < 5; n++) p.takeFor(who[0], 1000, 0.002 ether, purse, end, sign(p, keys[0], who[0], 1000, 0.002 ether, purse, n, end)); bytes memory s = sign(p, keys[0], who[0], 1000, 1, purse, 5, end); vm.expectRevert(FortPocket.FeeTooHigh.selector); p.takeFor(who[0], 1000, 1, purse, end, s);
        s = sign(p, keys[0], who[0], 1000, type(uint256).max, purse, 5, end); vm.expectRevert(FortPocket.FeeTooHigh.selector); p.takeFor(who[0], 1000, type(uint256).max, purse, end, s); p.takeFor(who[0], 1000, 0, purse, end, sign(p, keys[0], who[0], 1000, 0, purse, 5, end)); assertEq(purse.balance, 0.01 ether);
        vm.prank(who[0]); p.take(1 ether - 6000); assertEq(who[0].balance, 1 ether); p.takeFor(who[1], 1000, 0.01 ether, purse, end, sign(p, keys[1], who[1], 1000, 0.01 ether, purse, 0, end)); // the others keep theirs
        s = sign(p, keys[2], who[2], 1000, 0.01 ether + 1, purse, 0, end); vm.expectRevert(FortPocket.FeeTooHigh.selector); p.takeFor(who[2], 1000, 0.01 ether + 1, purse, end, s);
    }

    function test_no_money_for_the_fee_means_nothing_moves() public {
        FortPocket p = usdPocket(10e6); uint256 end = block.timestamp + 600; bytes memory s = sign(p, keys[0], who[0], 10e6, 0.05e6, purse, 0, end); vm.expectRevert(FortPocket.TransferFailed.selector); p.takeFor(who[0], 10e6, 0.05e6, purse, end, s); (uint128 taken, uint128 fees, uint64 count) = got(p, 0); assertEq(taken + fees + count, 0); assertEq(usd.balanceOf(who[0]), 0);
        p.takeFor(who[0], 9.95e6, 0.05e6, purse, end, sign(p, keys[0], who[0], 9.95e6, 0.05e6, purse, 0, end)); assertEq(p.held(), 0);
    }

    // ---------------------------------------------------------------- the person who opened it

    function test_take_back_when_the_date_has_come() public {
        FortPocket p = open(COIN, 10 ether, uint64(block.timestamp + 30 days), 0, 0.1 ether); vm.prank(eve); vm.expectRevert(FortPocket.NotAllowed.selector); p.takeBack(1); vm.prank(who[0]); vm.expectRevert(FortPocket.NotAllowed.selector); p.takeBack(1); vm.prank(paul); vm.expectRevert(FortPocket.TooEarly.selector); p.takeBack(1); vm.prank(who[0]); p.take(1 ether);
        vm.warp(block.timestamp + 30 days); vm.startPrank(paul); p.takeBack(2 ether); assertEq(paul.balance, 92 ether); vm.expectRevert(FortPocket.BadAmount.selector); p.takeBack(0); p.takeBack(type(uint256).max); assertEq(paul.balance, 99 ether); vm.expectRevert(FortPocket.BadAmount.selector); p.takeBack(1); vm.stopPrank();
    }

    function test_take_back_at_any_time_without_a_date() public { FortPocket p = usdPocket(20e6); vm.prank(paul); p.takeBack(type(uint256).max); assertEq(usd.balanceOf(paul), 20e6); vm.prank(who[0]); vm.expectRevert(FortPocket.TransferFailed.selector); p.take(1); }

    function test_what_arrived_by_mistake_comes_out_and_nothing_else() public {
        FortPocket p = open(COIN, 10 ether, uint64(block.timestamp + 30 days), 0, 0.1 ether); usd.mint(address(p), 5e6); vm.prank(eve); vm.expectRevert(FortPocket.NotAllowed.selector); p.takeOther(address(usd)); vm.startPrank(paul); p.takeOther(address(usd)); assertEq(usd.balanceOf(paul), 5e6); vm.expectRevert(FortPocket.WrongMoney.selector); p.takeOther(COIN); vm.expectRevert(FortPocket.BadAmount.selector); p.takeOther(address(usd)); vm.stopPrank(); assertEq(p.held(), 10 ether);
        uint128[] memory m = new uint128[](5); for (uint256 i; i < 5; i++) m[i] = 1e6; vm.prank(paul); FortPocket q = FortPocket(payable(shop.open(address(usd), uint64(block.timestamp + 1 days), 0, who, m, bytes32(uint256(3))))); usd.mint(address(q), 9e6); vm.deal(eve, 2 ether); vm.prank(eve); (bool ok,) = address(q).call{value: 1 ether}(""); assertFalse(ok); new Forcer{value: 1 ether}(payable(address(q))); uint256 had = paul.balance; vm.startPrank(paul); q.takeOther(COIN); assertEq(paul.balance, had + 1 ether); vm.expectRevert(FortPocket.WrongMoney.selector); q.takeOther(address(usd)); vm.stopPrank();
    }

    function test_anybody_can_add_coin() public { FortPocket p = coinPocket(); vm.deal(eve, 3 ether); vm.prank(eve); (bool ok,) = address(p).call{value: 3 ether}(""); assertTrue(ok); assertEq(p.held(), 13 ether); }

    // ---------------------------------------------------------------- wallets and tokens that play tricks

    function trick(bytes memory again) internal returns (FortPocket p, Greedy g) {
        g = new Greedy(); address[] memory a = new address[](2); uint128[] memory m = new uint128[](2); (a[0], a[1], m[0], m[1]) = (address(g), who[0], 5 ether, 1 ether); vm.deal(address(g), 0); vm.prank(paul); p = FortPocket(payable(shop.open{value: 10 ether}(COIN, 0, 1 ether, a, m, 0))); g.aim(p, again);
    }

    function test_no_second_payment_during_the_first() public {
        (FortPocket p, Greedy g) = trick(abi.encodeCall(FortPocket.take, (1 ether))); g.go(1 ether); assertTrue(g.tried()); assertFalse(g.worked()); assertEq(address(g).balance, 1 ether);
        uint256 end = block.timestamp + 600; bytes memory s = sign(p, keys[0], who[0], 1 ether, 0, purse, 0, end); (p, g) = trick(""); s = sign(p, keys[0], who[0], 1 ether, 0, purse, 0, end); g.aim(p, abi.encodeCall(FortPocket.takeFor, (who[0], 1 ether, 0, purse, end, s))); g.go(1 ether); assertTrue(g.tried()); assertFalse(g.worked()); assertEq(who[0].balance, 0);
    }

    function test_the_fee_cannot_open_a_second_payment() public { // the address that receives the fee is a wallet of the list too
        (FortPocket p, Greedy g) = trick(abi.encodeCall(FortPocket.take, (5 ether))); uint256 end = block.timestamp + 600; p.takeFor(who[0], 0.5 ether, 0.1 ether, address(g), end, sign(p, keys[0], who[0], 0.5 ether, 0.1 ether, address(g), 0, end)); assertTrue(g.tried()); assertFalse(g.worked()); assertEq(address(g).balance, 0.1 ether);
    }

    function test_an_owner_that_is_a_contract_gets_its_money_once() public {
        Greedy g = new Greedy(); address[] memory a = new address[](1); uint128[] memory m = new uint128[](1); (a[0], m[0]) = (who[0], 1 ether); vm.deal(address(g), 6 ether); vm.prank(address(g)); FortPocket p = FortPocket(payable(shop.open{value: 6 ether}(COIN, 0, 0, a, m, 0))); g.aim(p, abi.encodeCall(FortPocket.takeBack, (3 ether))); g.back(3 ether); assertFalse(g.worked()); assertEq(p.held(), 3 ether);
    }

    function test_a_wallet_that_refuses_money_blocks_nobody() public {
        Refuses r = new Refuses(); address[] memory a = new address[](2); uint128[] memory m = new uint128[](2); (a[0], a[1], m[0], m[1]) = (address(r), who[0], 1 ether, 1 ether); vm.prank(paul); FortPocket p = FortPocket(payable(shop.open{value: 2 ether}(COIN, 0, 0, a, m, 0))); vm.expectRevert(FortPocket.TransferFailed.selector); r.go(p, 1 ether); vm.prank(who[0]); p.take(1 ether); assertEq(who[0].balance, 1 ether);
    }

    function test_tokens_that_answer_badly() public {
        address[] memory a = new address[](1); uint128[] memory m = new uint128[](1); (a[0], m[0]) = (who[0], 100); QuietToken q = new QuietToken(); LyingToken l = new LyingToken(); TaxedToken t = new TaxedToken(); vm.startPrank(paul); FortPocket pq = FortPocket(payable(shop.open(address(q), 0, 0, a, m, 0))); FortPocket pl = FortPocket(payable(shop.open(address(l), 0, 0, a, m, 0))); FortPocket pt = FortPocket(payable(shop.open(address(t), 0, 0, a, m, 0))); vm.stopPrank(); q.mint(address(pq), 100); l.mint(address(pl), 100); t.mint(address(pt), 100);
        vm.startPrank(who[0]); pq.take(100); assertEq(q.balanceOf(who[0]), 100); vm.expectRevert(FortPocket.TransferFailed.selector); pl.take(100); pt.take(100); assertEq(t.balanceOf(who[0]), 99); vm.expectRevert(FortPocket.OverMaximum.selector); pt.take(1); vm.stopPrank();
    }

    // ---------------------------------------------------------------- opening with a price: all of it, or nothing

    address constant BOX = address(0xB0C5); MockToken fort;
    function rules() internal view returns (uint128[] memory m) { m = new uint128[](5); for (uint256 i; i < 5; i++) m[i] = most[i] * 1e6; }
    function rich() internal { fort = new MockToken(); usd.mint(paul, 100e6); fort.mint(paul, 1000 ether); }

    function test_paid_in_dollars_with_dollars_inside() public {
        rich(); vm.startPrank(paul); usd.approve(address(shop), 64e6); vm.recordLogs(); FortPocket p = FortPocket(payable(shop.openPaid(address(usd), 0, 1e5, who, rules(), 0, 60e6, FortPockets.Price(address(usd), 4e6, BOX)))); vm.stopPrank();
        assertEq(p.owner(), paul); assertEq(p.held(), 60e6); assertEq(usd.balanceOf(BOX), 4e6); assertEq(usd.balanceOf(paul), 36e6); assertEq(usd.allowance(paul, address(shop)), 0); assertEq(usd.balanceOf(address(shop)), 0); assertTrue(shop.made(address(p)));
        Vm.Log[] memory l = vm.getRecordedLogs(); assertEq(l.length, 2); assertEq(l[1].topics[0], keccak256("Paid(address,address,address,uint256)")); assertEq(l[1].topics[1], bytes32(uint256(uint160(address(p))))); assertEq(l[1].topics[2], bytes32(uint256(uint160(address(usd))))); assertEq(l[1].topics[3], bytes32(uint256(uint160(BOX)))); assertEq(abi.decode(l[1].data, (uint256)), 4e6);
        vm.prank(who[0]); p.take(10e6); assertEq(usd.balanceOf(who[0]), 10e6);
    }

    function test_paid_in_the_other_token_for_a_pocket_of_coin() public {
        rich(); vm.startPrank(paul); fort.approve(address(shop), 25 ether); uint128[] memory m = rules(); FortPocket p = FortPocket(payable(shop.openPaid{value: 3 ether}(COIN, 0, 1, who, m, 0, 0, FortPockets.Price(address(fort), 25 ether, BOX)))); assertEq(p.held(), 3 ether); assertEq(fort.balanceOf(BOX), 25 ether); assertEq(address(shop).balance, 0);
        // coin cannot be asked for as a token, in a pocket or as a price
        vm.expectRevert(FortPockets.NotPaid.selector); shop.openPaid{value: 1 ether}(COIN, 0, 1, who, m, bytes32(uint256(5)), 1, FortPockets.Price(address(fort), 0, BOX)); vm.expectRevert(FortPockets.NotPaid.selector); shop.openPaid{value: 1 ether}(COIN, 0, 1, who, m, bytes32(uint256(5)), 0, FortPockets.Price(COIN, 1, BOX)); vm.stopPrank();
    }

    function test_no_price_no_pocket_and_no_pocket_no_price() public {
        rich(); uint128[] memory m = rules(); FortPockets.Price memory four = FortPockets.Price(address(usd), 4e6, BOX); vm.startPrank(paul); vm.expectRevert(); shop.openPaid(address(usd), 0, 1, who, m, 0, 50e6, four); // nothing allowed
        usd.approve(address(shop), 53e6); vm.expectRevert(); shop.openPaid(address(usd), 0, 1, who, m, 0, 50e6, four); // one dollar short: the price was taken, and comes back
        assertEq(usd.balanceOf(BOX), 0); assertEq(usd.balanceOf(paul), 100e6); assertEq(usd.allowance(paul, address(shop)), 53e6); usd.approve(address(shop), 200e6); m[1] = 0; vm.expectRevert(FortPocket.BadList.selector); shop.openPaid(address(usd), 0, 1, who, m, 0, 50e6, four); assertEq(usd.balanceOf(BOX), 0);
        m[1] = 5; vm.expectRevert(); shop.openPaid(address(usd), 0, 1, who, m, 0, 97e6, four); assertEq(usd.balanceOf(paul), 100e6); shop.openPaid(address(usd), 0, 1, who, m, 0, 96e6, four); vm.expectRevert(); shop.openPaid(address(usd), 0, 1, who, m, 0, 0, FortPockets.Price(address(usd), 0, BOX)); vm.stopPrank(); // the same number again: no second pocket
    }

    /// the whole point of the approval: whoever else calls, only their own money can move
    function test_an_approval_is_useless_to_anybody_else() public {
        rich(); vm.prank(paul); usd.approve(address(shop), type(uint256).max); uint128[] memory m = rules(); vm.startPrank(eve); vm.expectRevert(); shop.openPaid(address(usd), 0, 1, who, m, 0, 10e6, FortPockets.Price(address(usd), 0, eve)); vm.expectRevert(); shop.openPaid(address(usd), 0, 1, who, m, 0, 0, FortPockets.Price(address(usd), 4e6, eve));
        // the pocket itself, or the shop, as a target: neither can be made to call transferFrom for someone else
        vm.expectRevert(); shop.openPaid(address(shop), 0, 1, who, m, 0, 1, FortPockets.Price(address(usd), 0, eve)); vm.stopPrank(); assertEq(usd.balanceOf(paul), 100e6); assertEq(usd.balanceOf(eve), 0);
    }

    function test_tokens_that_answer_badly_as_a_price() public {
        rich(); uint128[] memory m = rules(); QuietPay q = new QuietPay(); LyingToken l = new LyingToken(); TaxedPay t = new TaxedPay(); q.mint(paul, 100); l.mint(paul, 100); t.mint(paul, 200); vm.startPrank(paul);
        shop.openPaid(COIN, 0, 1, who, m, bytes32(uint256(1)), 0, FortPockets.Price(address(q), 40, BOX)); assertEq(q.balanceOf(BOX), 40); vm.expectRevert(FortPockets.NotPaid.selector); shop.openPaid(COIN, 0, 1, who, m, bytes32(uint256(2)), 0, FortPockets.Price(address(l), 40, BOX)); vm.expectRevert(FortPockets.NotPaid.selector); shop.openPaid(COIN, 0, 1, who, m, bytes32(uint256(2)), 0, FortPockets.Price(eve, 40, BOX));
        t.approve(address(shop), 200); vm.expectRevert(FortPockets.NotPaid.selector); shop.openPaid(address(t), 0, 1, who, m, bytes32(uint256(2)), 100, FortPockets.Price(address(t), 0, BOX)); vm.stopPrank(); // a pocket never says that it holds more than what came
    }

    function test_a_token_that_calls_back_opens_nothing_for_somebody_else() public {
        rich(); uint128[] memory m = rules(); Caller c = new Caller(shop, address(usd), who, m); vm.startPrank(paul); usd.approve(address(shop), type(uint256).max); address p = shop.openPaid(address(usd), 0, 1, who, m, 0, 20e6, FortPockets.Price(address(c), 7, BOX)); vm.stopPrank();
        assertTrue(c.tried()); assertFalse(c.worked()); assertEq(usd.balanceOf(p), 20e6); assertEq(usd.balanceOf(paul), 80e6); assertEq(FortPocket(payable(p)).owner(), paul);
    }

    function testFuzz_a_price_is_paid_exactly_or_nothing_moves(uint96 inside, uint96 price, uint96 has, uint96 allowed) public {
        MockToken x = new MockToken(); x.mint(paul, has); vm.startPrank(paul); x.approve(address(shop), allowed); uint256 sum = uint256(inside) + price; try shop.openPaid(address(x), 0, 1, who, rules(), 0, inside, FortPockets.Price(address(x), price, BOX)) returns (address p) { assertLe(sum, has); assertLe(sum, allowed); assertEq(x.balanceOf(p), inside); assertEq(x.balanceOf(BOX), price); assertEq(x.balanceOf(paul), has - sum); }
        catch { assertTrue(sum > has || sum > allowed); assertEq(x.balanceOf(paul), has); assertEq(x.balanceOf(BOX), 0); } vm.stopPrank(); assertEq(x.balanceOf(address(shop)), 0);
    }

    // ---------------------------------------------------------------- any order of things

    function testFuzz_accounts_always_balance(uint256 seed, uint8 steps) public {
        FortPocket p = seed & 1 == 0 ? coinPocket() : usdPocket(30e6); uint256 end = block.timestamp + 1 days; address tk = p.token(); uint256 put = p.held(); uint256 paulHad = tk == COIN ? paul.balance : usd.balanceOf(paul); uint256 unit = tk == COIN ? 0.1 ether : 1e6;
        for (uint256 n; n < steps % 40; n++) {
            seed = uint256(keccak256(abi.encode(seed, n))); uint256 i = seed % 5; uint256 amount = (seed >> 8) % (uint256(most[i]) * unit * 3 / 2); uint256 act = (seed >> 128) % 8; (, , uint64 count) = got(p, i);
            if (act < 3) { vm.prank(who[i]); try p.take(amount) {} catch {} }
            else if (act < 6) { uint256 fee = (seed >> 64) % (uint256(p.feeMost()) / 2); bytes memory s = sign(p, keys[i], who[i], amount, fee, purse, count, end); vm.prank(relay); try p.takeFor(who[i], amount, fee, purse, end, s) {} catch {} }
            else if (act == 6) { vm.prank(paul); try p.takeBack(amount / 20) {} catch {} }
            else { if (tk == COIN) { vm.deal(address(this), amount); (bool ok,) = address(p).call{value: amount}(""); assertTrue(ok); } else usd.mint(address(p), amount); put += amount; }
        }
        uint256 out; for (uint256 i; i < 5; i++) { (uint128 taken, uint128 fees,) = got(p, i); assertLe(taken, uint256(most[i]) * unit); assertLe(fees, p.feeMost()); assertEq(tk == COIN ? who[i].balance : usd.balanceOf(who[i]), taken); out += uint256(taken) + fees; }
        uint256 back = (tk == COIN ? paul.balance : usd.balanceOf(paul)) - paulHad; assertEq(put, out + back + p.held());
    }
    receive() external payable {}
}
import {Vm} from "forge-std/Vm.sol";

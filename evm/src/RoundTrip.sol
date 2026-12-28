// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// "Can this token be sold again?" Buys a little with the network's coin, then sells it all back, on an exchange's own router.
/// NEVER deployed and never paid for: the server runs this constructor inside an eth_call, the node returns the numbers and
/// forgets everything. Answer: (stage, bought, expectedBought, back, expectedBack)
///   stage 0 = the purchase did not work (nothing learnt) · 1 = bought, but the sale FAILS · 2 = both work
interface IERC { function balanceOf(address) external view returns (uint256); function approve(address, uint256) external returns (bool); }
interface IV2 {
    function getAmountsOut(uint256, address[] calldata) external view returns (uint256[] memory);
    function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256, address[] calldata, address, uint256) external payable;
    function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256, uint256, address[] calldata, address, uint256) external;
}
interface IV3A { struct P { bytes path; address recipient; uint256 deadline; uint256 amountIn; uint256 min; } function exactInput(P calldata) external payable returns (uint256); }
interface IV3B { struct P { bytes path; address recipient; uint256 amountIn; uint256 min; } function exactInput(P calldata) external payable returns (uint256); }

contract RoundTrip {
    constructor(uint8 kind, address router, address coin, address token, uint24 fee) payable {
        (uint256 stage, uint256 got, uint256 wantGot, uint256 back, uint256 wantBack) = run(kind, router, coin, token, fee);
        bytes memory r = abi.encode(stage, got, wantGot, back, wantBack);
        assembly { return(add(r, 32), mload(r)) }
    }

    function run(uint8 kind, address router, address coin, address token, uint24 fee) private returns (uint256, uint256 got, uint256 wantGot, uint256 back, uint256 wantBack) {
        bool ok; (ok, wantGot) = swap(kind, router, coin, token, fee, msg.value, true);
        got = bal(token); if (!ok || got == 0) return (0, 0, wantGot, 0, 0);
        // approve() may return nothing on old tokens: only a revert counts
        (ok,) = token.call(abi.encodeWithSelector(IERC.approve.selector, router, got)); if (!ok) return (1, got, wantGot, 0, 0);
        uint256 b0 = bal(coin); (ok, wantBack) = swap(kind, router, token, coin, fee, got, false); back = bal(coin) - b0;
        return (ok && back > 0 ? 2 : 1, got, wantGot, back, wantBack);
    }

    function bal(address t) private view returns (uint256) {
        (bool ok, bytes memory r) = t.staticcall(abi.encodeWithSelector(IERC.balanceOf.selector, address(this)));
        return ok && r.length >= 32 ? abi.decode(r, (uint256)) : 0;
    }

    function swap(uint8 kind, address router, address a, address b, uint24 fee, uint256 amount, bool pay) private returns (bool ok, uint256 want) {
        bytes memory data; bytes memory r; uint256 dl = block.timestamp + 600;
        if (kind == 2) {
            address[] memory p = new address[](2); p[0] = a; p[1] = b;
            (ok, r) = router.staticcall(abi.encodeWithSelector(IV2.getAmountsOut.selector, amount, p));
            if (!ok) return (false, 0);
            want = abi.decode(r, (uint256[]))[1];
            data = pay ? abi.encodeWithSelector(IV2.swapExactETHForTokensSupportingFeeOnTransferTokens.selector, 0, p, address(this), dl)
                : abi.encodeWithSelector(IV2.swapExactTokensForTokensSupportingFeeOnTransferTokens.selector, amount, 0, p, address(this), dl);
            (ok,) = router.call{value: pay ? amount : 0}(data);
        } else {
            bytes memory path = abi.encodePacked(a, fee, b);
            data = kind == 3 ? abi.encodeWithSelector(IV3A.exactInput.selector, IV3A.P(path, address(this), dl, amount, 0)) : abi.encodeWithSelector(IV3B.exactInput.selector, IV3B.P(path, address(this), amount, 0));
            (ok, r) = router.call{value: pay ? amount : 0}(data);
            if (ok && r.length >= 32) want = abi.decode(r, (uint256));
        }
    }
}

# Additional permission

Fort Wallet can connect to other sites with WalletConnect's library (WalletKit, by Reown, Inc.). That library has its own licence, which
is not an open-source licence. So that you can still share a modified version of Fort Wallet that uses it:

> Additional permission under GNU AGPL version 3 section 7
>
> If you modify this Program, or any covered work, by linking or combining it with WalletKit by Reown, Inc. (or a modified version of that
> library), containing parts covered by the terms of the WalletConnect Community License Agreement, the licensors of this Program grant you
> additional permission to convey the resulting work.

The library itself is not in this repository. You accept its licence when you build it (`npm run build:walletconnect`, in `web/`). Its text is
in `web/public/walletconnect-license.txt`. Portions © 2025 Reown, Inc. All Rights Reserved.

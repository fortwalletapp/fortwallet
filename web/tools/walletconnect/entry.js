// What the page "Connect an app" uses from WalletConnect (WalletKit), and a QR code reader (Safari has none of its own).
import { WalletKit } from '@reown/walletkit';
import { Core } from '@walletconnect/core';
import { buildApprovedNamespaces, getSdkError } from '@walletconnect/utils';
import jsQR from 'jsqr';
export { WalletKit, Core, buildApprovedNamespaces, getSdkError, jsQR };

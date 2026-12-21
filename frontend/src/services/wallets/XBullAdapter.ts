import { WalletAdapter } from "./WalletAdapter";

declare global {
  interface Window {
    xBullSDK?: {
      connect: (params: { canRequestPublicKey: boolean; canRequestSign: boolean }) => Promise<void>;
      getPublicKey: () => Promise<string>;
      signTransaction: (params: { xdr: string; network: string }) => Promise<string>;
    };
  }
}

const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
const PUBLIC_PASSPHRASE = "Public Global Stellar Network ; September 2015";

export class XBullAdapter implements WalletAdapter {
  id = "xbull";
  name = "xBull";
  icon = "🐂";
  installUrl = "https://xbull.app";
  installHint = "Install the xBull browser extension.";

  async isInstalled(): Promise<boolean> {
    return !!window.xBullSDK;
  }

  async connect(): Promise<string> {
    if (!window.xBullSDK) {
      throw new Error("xBull wallet not found. Install it from xbull.app");
    }
    await window.xBullSDK.connect({ canRequestPublicKey: true, canRequestSign: true });
    return window.xBullSDK.getPublicKey();
  }

  async getCurrentAccount(): Promise<string | null> {
    if (!window.xBullSDK) return null;
    try {
      return await window.xBullSDK.getPublicKey();
    } catch {
      return null;
    }
  }

  async disconnect(): Promise<void> {
    // Basic disconnect
  }

  async signTransaction(xdr: string, networkPassphrase?: string): Promise<string> {
    if (!window.xBullSDK) {
      throw new Error("xBull wallet not found. Install it from xbull.app");
    }
    if (!xdr) {
      throw new Error("Transaction XDR is required");
    }
    // xBull uses 'testnet' or 'public' for network
    let networkName: "testnet" | "public";
    if (!networkPassphrase) {
      networkName = "public";
    } else if (networkPassphrase === TESTNET_PASSPHRASE) {
      networkName = "testnet";
    } else if (networkPassphrase === PUBLIC_PASSPHRASE) {
      networkName = "public";
    } else {
      throw new Error(`Unsupported network passphrase: ${networkPassphrase}`);
    }
    return window.xBullSDK.signTransaction({ xdr, network: networkName });
  }
}
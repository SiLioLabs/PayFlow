import { WalletAdapter } from "./WalletAdapter";

declare global {
  interface Window {
    lobstr?: {
      isConnected: () => boolean;
      getPublicKey: () => Promise<string>;
      signTransaction: (xdr: string) => Promise<string>;
    };
  }
}

export class LobstrAdapter implements WalletAdapter {
  id = "lobstr";
  name = "Lobstr";
  icon = "🦞";
  installUrl = "https://lobstr.co";
  installHint = "Install the Lobstr browser extension.";

  async isInstalled(): Promise<boolean> {
    return !!window.lobstr;
  }

  async connect(): Promise<string> {
    if (!window.lobstr) {
      throw new Error("Lobstr wallet not found. Install it from lobstr.co");
    }
    return window.lobstr.getPublicKey();
  }

  async getCurrentAccount(): Promise<string | null> {
    if (!window.lobstr || !window.lobstr.isConnected()) return null;
    return window.lobstr.getPublicKey();
  }

  async disconnect(): Promise<void> {
    // Basic disconnect
  }

  async signTransaction(xdr: string): Promise<string> {
    if (!window.lobstr) {
      throw new Error("Lobstr wallet not found. Install it from lobstr.co");
    }
    if (!window.lobstr.isConnected()) {
      throw new Error("Lobstr wallet is not connected. Please connect first.");
    }
    return window.lobstr.signTransaction(xdr);
  }
}
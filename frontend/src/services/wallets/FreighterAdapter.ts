import { WalletAdapter } from "./WalletAdapter";

declare global {
  interface Window {
    freighter?: {
      isConnected: () => Promise<boolean>;
      getPublicKey: () => Promise<string>;
      getNetwork: () => Promise<{ network: string; networkPassphrase: string }>;
      signTransaction: (xdr: string, opts: { networkPassphrase: string }) => Promise<string>;
    };
  }
}

export class FreighterAdapter implements WalletAdapter {
  id = "freighter";
  name = "Freighter";
  icon = "🚢";
  installUrl = "https://freighter.app";
  installHint = "Install the Freighter browser extension.";

  async isInstalled(): Promise<boolean> {
    return !!window.freighter;
  }

  async connect(): Promise<string> {
    if (!window.freighter) {
      throw new Error("Freighter wallet not found. Install it from freighter.app");
    }
    let connected: boolean;
    try {
      connected = await window.freighter.isConnected();
    } catch (err) {
      throw new Error(
        `Freighter connection failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    if (!connected) {
      throw new Error("Please unlock Freighter and allow access.");
    }
    try {
      return await window.freighter.getPublicKey();
    } catch (err) {
      throw new Error(
        `Freighter rejected access: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  async getCurrentAccount(): Promise<string | null> {
    if (!window.freighter || !(await window.freighter.isConnected())) return null;
    return window.freighter.getPublicKey();
  }

  async getNetwork(): Promise<{ network: string; networkPassphrase: string }> {
    if (!window.freighter) {
      throw new Error("Freighter wallet not found. Install it from freighter.app");
    }
    try {
      return await window.freighter.getNetwork();
    } catch (err) {
      throw new Error(
        `Freighter failed to report network: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  async disconnect(): Promise<void> {
    // Freighter doesn't have a formal disconnect API, but we clear our state.
  }

  async signTransaction(xdr: string, networkPassphrase?: string): Promise<string> {
    if (!window.freighter) {
      throw new Error("Freighter wallet not found. Install it from freighter.app");
    }
    const expectedPassphrase = networkPassphrase || "Test SDF Network ; September 2015";
    const current = await this.getNetwork();
    if (current.networkPassphrase !== expectedPassphrase) {
      throw new Error(
        `Network mismatch: Freighter is on "${current.network}" (${current.networkPassphrase}), expected ${expectedPassphrase}.`
      );
    }
    try {
      return await window.freighter.signTransaction(xdr, {
        networkPassphrase: expectedPassphrase,
      });
    } catch (err) {
      throw new Error(
        `Freighter rejected transaction: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
}

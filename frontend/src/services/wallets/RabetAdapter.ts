import { WalletAdapter } from "./WalletAdapter";

declare global {
  interface Window {
    rabet?: {
      connect: () => Promise<void>;
      getPublicKey: () => Promise<string>;
      signTransaction: (params: { xdr: string; network: string }) => Promise<string>;
    };
  }
}

const RABET_NOT_FOUND = "Rabet wallet not found. Install it from rabet.io";

export class RabetAdapter implements WalletAdapter {
  id = "rabet";
  name = "Rabet";
  icon = "🟣";
  installUrl = "https://rabet.io";
  installHint = "Install Rabet for a browser-based Stellar wallet.";

  async isInstalled(): Promise<boolean> {
    return !!window.rabet;
  }

  async connect(): Promise<string> {
    if (!window.rabet) {
      throw new Error(RABET_NOT_FOUND);
    }
    try {
      await window.rabet.connect();
      return await window.rabet.getPublicKey();
    } catch (err) {
      throw new Error(
        `Rabet connection failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  async disconnect(): Promise<void> {
    // Rabet has no formal disconnect API; the host app clears its wallet state.
  }

  async signTransaction(xdr: string, networkPassphrase?: string): Promise<string> {
    if (!window.rabet) {
      throw new Error(RABET_NOT_FOUND);
    }
    if (!xdr) {
      throw new Error("Rabet signTransaction requires a transaction XDR");
    }
    const network = networkPassphrase?.includes("Test SDF") ? "testnet" : "public";
    try {
      return await window.rabet.signTransaction({ xdr, network });
    } catch (err) {
      throw new Error(
        `Rabet signing failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
}
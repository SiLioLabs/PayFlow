import { WalletAdapter } from "./WalletAdapter";

declare global {
  interface Window {
    albedo?: {
      getPublicKey: () => Promise<string>;
      signTransaction: (params: {
        xdr: string;
        networkPassphrase: string;
      }) => Promise<string>;
    };
  }
}

const DEFAULT_NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";
const MISSING_EXTENSION_ERROR =
  "Albedo wallet not found. Install it from albedo.link";

export class AlbedoAdapter implements WalletAdapter {
  id = "albedo";
  name = "Albedo";
  icon = "🔷";
  installUrl = "https://albedo.link";
  installHint = "Install Albedo to sign with a hardware-backed Stellar key.";

  async isInstalled(): Promise<boolean> {
    return !!window.albedo;
  }

  async connect(): Promise<string> {
    if (!window.albedo) {
      throw new Error(MISSING_EXTENSION_ERROR);
    }
    try {
      const publicKey = await window.albedo.getPublicKey();
      if (!publicKey) {
        throw new Error("Albedo did not return a public key");
      }
      return publicKey;
    } catch (error) {
      throw this.normalizeError(error, "Failed to connect to Albedo");
    }
  }

  async disconnect(): Promise<void> {
    // Albedo has no persistent session to clear; the host app owns wallet state.
  }

  async signTransaction(xdr: string, networkPassphrase?: string): Promise<string> {
    if (!window.albedo) {
      throw new Error(MISSING_EXTENSION_ERROR);
    }
    if (!xdr) {
      throw new Error("Cannot sign an empty transaction");
    }
    const passphrase = networkPassphrase || DEFAULT_NETWORK_PASSPHRASE;
    try {
      const signed = await window.albedo.signTransaction({
        xdr,
        networkPassphrase: passphrase,
      });
      if (!signed) {
        throw new Error("Albedo did not return a signed transaction");
      }
      return signed;
    } catch (error) {
      throw this.normalizeError(error, "Failed to sign transaction with Albedo");
    }
  }

  private normalizeError(error: unknown, fallback: string): Error {
    if (error instanceof Error) {
      const message = error.message || fallback;
      if (/network/i.test(message) && /mismatch|passphrase/i.test(message)) {
        return new Error(`Network mismatch: ${message}`);
      }
      return new Error(message);
    }
    if (typeof error === "string" && error) {
      if (/network/i.test(error) && /mismatch|passphrase/i.test(error)) {
        return new Error(`Network mismatch: ${error}`);
      }
      return new Error(error);
    }
    return new Error(fallback);
  }
}
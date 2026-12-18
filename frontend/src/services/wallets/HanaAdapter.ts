import { WalletAdapter } from "./WalletAdapter";

declare global {
  interface Window {
    hanaWallet?: {
      getPublicKey: () => Promise<string>;
      signTransaction: (xdr: string, network: string) => Promise<string>;
    };
  }
}

const MAINNET_PASSPHRASE = "Public Global Stellar Network ; September 2015";
const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

export class HanaAdapter implements WalletAdapter {
  id = "hana";
  name = "Hana";
  icon = "🌸";
  installUrl = "https://hanawallet.com";
  installHint = "Install the Hana browser extension.";

  async isInstalled(): Promise<boolean> {
    return !!window.hanaWallet;
  }

  async connect(): Promise<string> {
    if (!window.hanaWallet) {
      throw new Error("Hana wallet not found. Install it from hanawallet.com");
    }
    try {
      const publicKey = await window.hanaWallet.getPublicKey();
      if (!publicKey) {
        throw new Error("Hana wallet did not return a public key");
      }
      return publicKey;
    } catch (error) {
      throw new Error(
        `Failed to connect to Hana wallet: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  async getCurrentAccount(): Promise<string | null> {
    if (!window.hanaWallet) return null;
    try {
      return await window.hanaWallet.getPublicKey();
    } catch {
      return null;
    }
  }

  async disconnect(): Promise<void> {
    // Basic disconnect
  }

  async signTransaction(xdr: string, networkPassphrase?: string): Promise<string> {
    if (!window.hanaWallet) {
      throw new Error("Hana wallet not found. Install it from hanawallet.com");
    }
    if (networkPassphrase && networkPassphrase !== MAINNET_PASSPHRASE && networkPassphrase !== TESTNET_PASSPHRASE) {
      throw new Error(`Unsupported network passphrase for Hana wallet: ${networkPassphrase}`);
    }
    const networkName = networkPassphrase === TESTNET_PASSPHRASE ? "testnet" : "mainnet";
    try {
      return await window.hanaWallet.signTransaction(xdr, networkName);
    } catch (error) {
      throw new Error(
        `Failed to sign transaction with Hana wallet: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}
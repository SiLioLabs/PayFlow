import { useState, useCallback, useEffect } from "react";
import { Transaction } from "@stellar/stellar-sdk";
import { NETWORK_PASSPHRASE, server } from "../stellar";
import { ensureMainnetConfirmed } from "../utils/network";
import { WalletAdapter } from "../services/wallets/WalletAdapter";
import { FreighterAdapter } from "../services/wallets/FreighterAdapter";
import { XBullAdapter } from "../services/wallets/XBullAdapter";
import { LobstrAdapter } from "../services/wallets/LobstrAdapter";
import { HanaAdapter } from "../services/wallets/HanaAdapter";
import { AlbedoAdapter } from "../services/wallets/AlbedoAdapter";
import { RabetAdapter } from "../services/wallets/RabetAdapter";
import { WalletConnectAdapter } from "../services/wallets/WalletConnectAdapter";
import { useWalletStatus } from "./useWalletStatus";
import { STORAGE_KEYS, storage } from "../services/storage";

export const AVAILABLE_WALLETS = [
  new FreighterAdapter(),
  new XBullAdapter(),
  new LobstrAdapter(),
  new HanaAdapter(),
  new AlbedoAdapter(),
  new RabetAdapter(),
  new WalletConnectAdapter(),
];

export function useWallet() {
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [activeAdapterId, setActiveAdapterId] = useState<string | null>(null);
  const walletStatus = useWalletStatus();
  const { setConnected, reset, setConnecting, setError } = walletStatus;

  const activeAdapter: WalletAdapter | null =
    AVAILABLE_WALLETS.find((a) => a.id === activeAdapterId) || null;

  useEffect(() => {
    let mounted = true;

    async function revalidate() {
      const cachedPk = storage.get<string>(STORAGE_KEYS.WALLET_PUBLIC_KEY);
      const cachedId = storage.get<string>(STORAGE_KEYS.WALLET_ADAPTER_ID) || "freighter"; // default to freighter if legacy

      if (!cachedPk) {
        if (mounted) setReady(true);
        return;
      }

      const adapter = AVAILABLE_WALLETS.find((a) => a.id === cachedId);
      if (!adapter) {
        storage.remove(STORAGE_KEYS.WALLET_PUBLIC_KEY);
        storage.remove(STORAGE_KEYS.WALLET_ADAPTER_ID);
        if (mounted) setReady(true);
        return;
      }

      try {
        const isInstalled = await adapter.isInstalled();
        if (!isInstalled) {
          throw new Error("Wallet not installed");
        }

        // Some wallets require explicitly connecting again, others might just work.
        // For standard revalidation, we just assume it's still connected if we have the key,
        // or we try to connect quietly.
        const liveKey = await adapter.connect();

        if (mounted) {
          setPublicKey(liveKey);
          setActiveAdapterId(adapter.id);
          setConnected();
          storage.set(STORAGE_KEYS.WALLET_PUBLIC_KEY, liveKey);
          storage.set(STORAGE_KEYS.WALLET_ADAPTER_ID, adapter.id);
        }
      } catch {
        storage.remove(STORAGE_KEYS.WALLET_PUBLIC_KEY);
        storage.remove(STORAGE_KEYS.WALLET_ADAPTER_ID);
      } finally {
        if (mounted) setReady(true);
      }
    }

    revalidate();

    return () => {
      mounted = false;
    };
  }, [setConnected]);

  useEffect(() => {
    if (!activeAdapter?.getCurrentAccount) return;

    let active = true;
    let checking = false;
    const syncAccount = async () => {
      if (checking) return;
      checking = true;
      try {
        const account = await activeAdapter.getCurrentAccount!();
        if (!active) return;

        if (!account) {
          storage.remove(STORAGE_KEYS.WALLET_PUBLIC_KEY);
          storage.remove(STORAGE_KEYS.WALLET_ADAPTER_ID);
          setPublicKey(null);
          setActiveAdapterId(null);
          reset();
          return;
        }

        if (publicKey !== account) {
          storage.set(STORAGE_KEYS.WALLET_PUBLIC_KEY, account);
          setPublicKey(account);
          setConnected();
        }
      } catch {
        // A transient extension/RPC failure should not disconnect the wallet.
      } finally {
        checking = false;
      }
    };

    const interval = window.setInterval(syncAccount, 3000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [activeAdapter, publicKey, reset, setConnected]);

  const connect = useCallback(
    async (adapter: WalletAdapter) => {
      setConnecting();
      try {
        const isInstalled = await adapter.isInstalled();
        if (!isInstalled) {
          throw new Error(`${adapter.name} wallet not found. Please install it.`);
        }

        const key = await adapter.connect();
        storage.set(STORAGE_KEYS.WALLET_PUBLIC_KEY, key);
        storage.set(STORAGE_KEYS.WALLET_ADAPTER_ID, adapter.id);
        setPublicKey(key);
        setActiveAdapterId(adapter.id);
        setConnected();
      } catch (e: unknown) {
        const errorMsg = e instanceof Error ? e.message : "Failed to connect wallet";
        setError(errorMsg);
      }
    },
    [setConnecting, setConnected, setError]
  );

  const signAndSubmit = useCallback(
    async (xdr: string): Promise<string> => {
      if (!activeAdapter) throw new Error("No wallet connected");
      // Defense-in-depth mainnet gate for direct sign paths (e.g., SubscribeForm that bypasses useTransaction)
      if (!ensureMainnetConfirmed()) {
        throw new Error("Mainnet transaction cancelled");
      }
      const signed = await activeAdapter.signTransaction(xdr, NETWORK_PASSPHRASE);
      const tx = new Transaction(signed, NETWORK_PASSPHRASE);
      const result = await server.sendTransaction(tx);
      return result.hash;
    },
    [activeAdapter]
  );

  const disconnect = useCallback(async () => {
    if (activeAdapter) {
      try {
        await activeAdapter.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
    storage.remove(STORAGE_KEYS.WALLET_PUBLIC_KEY);
    storage.remove(STORAGE_KEYS.WALLET_ADAPTER_ID);
    setPublicKey(null);
    setActiveAdapterId(null);
    reset();
  }, [activeAdapter, reset]);

  return {
    publicKey,
    connect,
    signAndSubmit,
    disconnect,
    error: walletStatus.error,
    connecting: walletStatus.status === "connecting",
    connectionStatus: walletStatus.status,
    ready,
    activeAdapter,
  };
}

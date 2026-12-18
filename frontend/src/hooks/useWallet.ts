import { useState, useCallback, useEffect } from "react";
import { Transaction } from "@stellar/stellar-sdk";
import { NETWORK_PASSPHRASE, server } from "../stellar";
import { ensureMainnetConfirmed } from "../utils/network";
import type { WalletAdapter } from "../services/wallets/WalletAdapter";
import { useWalletStatus } from "./useWalletStatus";

const STORAGE_KEY_PK = "pf_wallet_pk";
const STORAGE_KEY_ID = "pf_wallet_id";

export interface WalletMetadata {
  id: string;
  name: string;
  icon?: string;
  installUrl?: string;
  installHint?: string;
}

export const AVAILABLE_WALLETS: WalletMetadata[] = [
  {
    id: "freighter",
    name: "Freighter",
    installUrl: "https://www.freighter.app/",
    installHint: "Install the Freighter browser extension",
  },
  {
    id: "xbull",
    name: "xBull",
    installUrl: "https://xbull.app/",
    installHint: "Install the xBull extension or app",
  },
  {
    id: "lobstr",
    name: "Lobstr",
    installUrl: "https://lobstr.co/",
    installHint: "Install the Lobstr extension or app",
  },
  {
    id: "hana",
    name: "Hana",
    installUrl: "https://hanawallet.io/",
    installHint: "Install the Hana extension",
  },
  {
    id: "albedo",
    name: "Albedo",
    installUrl: "https://albedo.link/",
    installHint: "Use Albedo in your browser",
  },
  {
    id: "rabet",
    name: "Rabet",
    installUrl: "https://rabet.io/",
    installHint: "Install the Rabet extension",
  },
  {
    id: "walletconnect",
    name: "WalletConnect",
    installUrl: "https://walletconnect.com/",
    installHint: "Connect with a WalletConnect-compatible wallet",
  },
];

type AdapterLoader = () => Promise<WalletAdapter>;

const ADAPTER_LOADERS: Record<string, AdapterLoader> = {
  freighter: async () => {
    const { FreighterAdapter } = await import("../services/wallets/FreighterAdapter");
    return new FreighterAdapter();
  },
  xbull: async () => {
    const { XBullAdapter } = await import("../services/wallets/XBullAdapter");
    return new XBullAdapter();
  },
  lobstr: async () => {
    const { LobstrAdapter } = await import("../services/wallets/LobstrAdapter");
    return new LobstrAdapter();
  },
  hana: async () => {
    const { HanaAdapter } = await import("../services/wallets/HanaAdapter");
    return new HanaAdapter();
  },
  albedo: async () => {
    const { AlbedoAdapter } = await import("../services/wallets/AlbedoAdapter");
    return new AlbedoAdapter();
  },
  rabet: async () => {
    const { RabetAdapter } = await import("../services/wallets/RabetAdapter");
    return new RabetAdapter();
  },
  walletconnect: async () => {
    const { WalletConnectAdapter } = await import(
      "../services/wallets/WalletConnectAdapter"
    );
    return new WalletConnectAdapter();
  },
};

const adapterCache = new Map<string, WalletAdapter>();
const adapterPromises = new Map<string, Promise<WalletAdapter>>();

export async function loadAdapter(id: string): Promise<WalletAdapter> {
  const cached = adapterCache.get(id);
  if (cached) return cached;

  const loader = ADAPTER_LOADERS[id];
  if (!loader) {
    throw new Error(`Unknown wallet adapter: ${id}`);
  }

  const pending = adapterPromises.get(id);
  if (pending) return pending;

  const promise = loader()
    .then((adapter) => {
      adapterCache.set(id, adapter);
      adapterPromises.delete(id);
      return adapter;
    })
    .catch((err) => {
      adapterPromises.delete(id);
      throw err;
    });

  adapterPromises.set(id, promise);
  return promise;
}

export function useWallet() {
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [activeAdapterId, setActiveAdapterId] = useState<string | null>(null);
  const [activeAdapter, setActiveAdapter] = useState<WalletAdapter | null>(null);
  const walletStatus = useWalletStatus();
  const { setConnected, reset, setConnecting, setError } = walletStatus;

  useEffect(() => {
    if (!activeAdapterId) {
      setActiveAdapter(null);
      return;
    }

    let cancelled = false;
    loadAdapter(activeAdapterId)
      .then((adapter) => {
        if (!cancelled) setActiveAdapter(adapter);
      })
      .catch(() => {
        if (!cancelled) setActiveAdapter(null);
      });

    return () => {
      cancelled = true;
    };
  }, [activeAdapterId]);

  useEffect(() => {
    let mounted = true;

    async function revalidate() {
      const cachedPk = localStorage.getItem(STORAGE_KEY_PK);
      const cachedId = localStorage.getItem(STORAGE_KEY_ID) || "freighter"; // default to freighter if legacy

      if (!cachedPk) {
        if (mounted) setReady(true);
        return;
      }

      if (!ADAPTER_LOADERS[cachedId]) {
        localStorage.removeItem(STORAGE_KEY_PK);
        localStorage.removeItem(STORAGE_KEY_ID);
        if (mounted) setReady(true);
        return;
      }

      try {
        const adapter = await loadAdapter(cachedId);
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
          localStorage.setItem(STORAGE_KEY_PK, liveKey);
          localStorage.setItem(STORAGE_KEY_ID, adapter.id);
        }
      } catch {
        localStorage.removeItem(STORAGE_KEY_PK);
        localStorage.removeItem(STORAGE_KEY_ID);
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
          localStorage.removeItem(STORAGE_KEY_PK);
          localStorage.removeItem(STORAGE_KEY_ID);
          setPublicKey(null);
          setActiveAdapterId(null);
          reset();
          return;
        }

        if (publicKey !== account) {
          localStorage.setItem(STORAGE_KEY_PK, account);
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
    async (adapterOrId: WalletAdapter | string) => {
      setConnecting();
      try {
        const adapter =
          typeof adapterOrId === "string"
            ? await loadAdapter(adapterOrId)
            : adapterOrId;

        const isInstalled = await adapter.isInstalled();
        if (!isInstalled) {
          throw new Error(`${adapter.name} wallet not found. Please install it.`);
        }

        const key = await adapter.connect();
        localStorage.setItem(STORAGE_KEY_PK, key);
        localStorage.setItem(STORAGE_KEY_ID, adapter.id);
        setPublicKey(key);
        setActiveAdapterId(adapter.id);
        setActiveAdapter(adapter);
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
      if (!activeAdapterId) throw new Error("No wallet connected");
      // Defense-in-depth mainnet gate for direct sign paths (e.g., SubscribeForm that bypasses useTransaction)
      if (!ensureMainnetConfirmed()) {
        throw new Error("Mainnet transaction cancelled");
      }
      const signed = await activeAdapter.signTransaction(xdr, NETWORK_PASSPHRASE);
      const tx = new Transaction(signed, NETWORK_PASSPHRASE);
      const result = await server.sendTransaction(tx);
      return result.hash;
    },
    [activeAdapter, activeAdapterId]
  );

  const disconnect = useCallback(async () => {
    if (activeAdapter) {
      try {
        await activeAdapter.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
    localStorage.removeItem(STORAGE_KEY_PK);
    localStorage.removeItem(STORAGE_KEY_ID);
    setPublicKey(null);
    setActiveAdapterId(null);
    setActiveAdapter(null);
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

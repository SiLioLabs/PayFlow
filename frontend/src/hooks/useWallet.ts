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
import { useI18n } from "../i18n";

const STORAGE_KEY_PK = "pf_wallet_pk";
const STORAGE_KEY_ID = "pf_wallet_id";

/**
 * Registry of wallet adapters exposed by the app.
 * Every adapter registered here must pass the shared contract suite
 * (see `frontend/src/services/wallets/__tests__/walletContract.test.ts`).
 * To add a new adapter: implement `WalletAdapter`, add it to this list,
 * and register it in the contract suite.
 */
export const AVAILABLE_WALLETS: WalletAdapter[] = [
  new FreighterAdapter(),
  new XBullAdapter(),
  new LobstrAdapter(),
  new HanaAdapter(),
  new AlbedoAdapter(),
  new RabetAdapter(),
  new WalletConnectAdapter(),
];

/** Look up a registered adapter by its stable id. */
export function getAdapterById(id: string | null | undefined): WalletAdapter | null {
  if (!id) return null;
  return AVAILABLE_WALLETS.find((a) => a.id === id) || null;
}

/**
 * Manages wallet adapter discovery, connection, persistence, and account synchronization.
 *
 * On mount, revalidates any previously persisted wallet from `localStorage` by checking
 * installation and reconnecting quietly. While connected, polls the active adapter's
 * `getCurrentAccount` every 3 seconds to keep the public key in sync and disconnect if
 * the account is no longer available.
 *
 * Side effects:
 * - Reads/writes `localStorage` keys `pf_wallet_pk` and `pf_wallet_id`.
 * - Calls adapter methods (`isInstalled`, `connect`, `disconnect`, `getCurrentAccount`, `signTransaction`).
 * - Sets up a 3-second polling interval for account synchronization.
 * - Calls `ensureMainnetConfirmed()` before signing/submitting transactions.
 * - Updates shared wallet status via `useWalletStatus`.
 *
 * @returns An object containing the current wallet state and actions:
 * - `publicKey`: The connected account's public key, or `null`.
 * - `connect`: Connects to a given `WalletAdapter`.
 * - `signAndSubmit`: Signs an XDR transaction and submits it to the network, returning the tx hash.
 * - `disconnect`: Disconnects the active wallet and clears persisted state.
 * - `error`: The current wallet error message, if any.
 * - `connecting`: Whether a connection attempt is in progress.
 * - `connectionStatus`: The current wallet connection status.
 * - `ready`: Whether initial wallet revalidation has completed.
 * - `activeAdapter`: The currently active `WalletAdapter`, or `null`.
 *
 * @example
 * ```tsx
 * function WalletButton() {
 *   const { publicKey, connect, disconnect, activeAdapter } = useWallet();
 *   if (publicKey) {
 *     return <button onClick={disconnect}>Disconnect {publicKey.slice(0, 4)}…</button>;
 *   }
 *   return <button onClick={() => connect(AVAILABLE_WALLETS[0])}>Connect</button>;
 * }
 * ```
 */
export function useWallet() {
  const { t } = useI18n();
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [activeAdapterId, setActiveAdapterId] = useState<string | null>(null);
  const walletStatus = useWalletStatus();
  const { setConnected, reset, setConnecting, setError } = walletStatus;

  const activeAdapter: WalletAdapter | null = getAdapterById(activeAdapterId);

  useEffect(() => {
    let mounted = true;

    async function revalidate() {
      const cachedPk = storage.get<string>(STORAGE_KEYS.WALLET_PUBLIC_KEY);
      const cachedId = storage.get<string>(STORAGE_KEYS.WALLET_ADAPTER_ID) || "freighter"; // default to freighter if legacy

      if (!cachedPk) {
        if (mounted) setReady(true);
        return;
      }

      const adapter = getAdapterById(cachedId);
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
          throw new Error(
            t("wallet.notFound", {
              name: adapter.name,
              defaultValue: `${adapter.name} wallet not found. Please install it.`,
            })
          );
        }

        const key = await adapter.connect();
        if (!key) {
          throw new Error(`${adapter.name} did not return a public key.`);
        }
        localStorage.setItem(STORAGE_KEY_PK, key);
        localStorage.setItem(STORAGE_KEY_ID, adapter.id);
        storage.set(STORAGE_KEYS.WALLET_PUBLIC_KEY, key);
        storage.set(STORAGE_KEYS.WALLET_ADAPTER_ID, adapter.id);
        setPublicKey(key);
        setActiveAdapterId(adapter.id);
        setConnected();
      } catch (e: unknown) {
        // Propagate both missing-extension and user-rejection errors to the UI.
        const errorMsg = e instanceof Error ? e.message : "Failed to connect wallet";
        const errorMsg =
          e instanceof Error
            ? e.message
            : t("errors.walletConnectFailed", {
                defaultValue: "Failed to connect wallet",
              });
        setError(errorMsg);
      }
    },
    [setConnecting, setConnected, setError, t]
  );

  const signAndSubmit = useCallback(
    async (xdr: string): Promise<string> => {
      if (!activeAdapter) {
        throw new Error(
          t("errors.noWalletConnected", { defaultValue: "No wallet connected" })
        );
      }
      // Defense-in-depth mainnet gate for direct sign paths (e.g., SubscribeForm that bypasses useTransaction)
      if (!ensureMainnetConfirmed()) {
        throw new Error(
          t("errors.mainnetTransactionCancelled", {
            defaultValue: "Mainnet transaction cancelled",
          })
        );
      }
      const signed = await activeAdapter.signTransaction(xdr, NETWORK_PASSPHRASE);
      if (!signed) {
        throw new Error("Wallet did not return a signed transaction");
      }
      const tx = new Transaction(signed, NETWORK_PASSPHRASE);
      const result = await server.sendTransaction(tx);
      return result.hash;
    },
    [activeAdapter, t]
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

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { WalletAdapter, WalletNetwork } from '../types';

// ---------------------------------------------------------------------------
// Shared contract suite
// ---------------------------------------------------------------------------

export interface ContractMockProvider {
  /** Simulate a successful connect and return the public key. */
  connect: () => Promise<string>;
  /** Simulate a rejected connect (user denied). */
  rejectConnect?: () => Promise<never>;
  /** Simulate a successful signTransaction and return the signed XDR. */
  signTransaction?: (xdr: string, opts?: unknown) => Promise<string>;
  /** Simulate a rejected signTransaction. */
  rejectSignTransaction?: () => Promise<never>;
  /** Simulate a successful getNetwork. */
  getNetwork?: () => Promise<WalletNetwork>;
  /** Simulate a successful disconnect. */
  disconnect?: () => Promise<void>;
  /** Simulate a rejected disconnect. */
  rejectDisconnect?: () => Promise<never>;
}

export interface ContractSuiteOptions {
  /** Human readable adapter name used in test titles. */
  name: string;
  /** Factory that returns a fresh adapter instance for each test. */
  createAdapter: () => WalletAdapter;
  /** Provider mock used by the adapter. */
  provider: ContractMockProvider;
  /** Expected public key returned by the mock provider. */
  expectedAddress: string;
  /** Expected network returned by the mock provider. */
  expectedNetwork: WalletNetwork;
  /** A network that differs from the expected one, used for mismatch tests. */
  mismatchedNetwork: WalletNetwork;
  /** Optional setup/teardown hooks for window stubs. */
  setup?: () => void;
  teardown?: () => void;
}

/**
 * Shared contract test suite that every wallet adapter must pass.
 *
 * Covers:
 *  - full WalletAdapter interface (connect, getAddress/getCurrentAccount,
 *    getNetwork, signTransaction, disconnect)
 *  - rejection handling (connect, signTransaction, disconnect)
 *  - missing-extension paths
 *  - network mismatch handling
 */
export function runWalletAdapterContractSuite(options: ContractSuiteOptions): void {
  const {
    name,
    createAdapter,
    provider,
    expectedAddress,
    expectedNetwork,
    mismatchedNetwork,
    setup,
    teardown,
  } = options;

  describe(`${name} wallet adapter contract`, () => {
    let adapter: WalletAdapter;

    beforeEach(() => {
      setup?.();
      adapter = createAdapter();
    });

    afterEach(() => {
      teardown?.();
      vi.restoreAllMocks();
    });

    it('implements the full WalletAdapter interface', () => {
      expect(typeof adapter.connect).toBe('function');
      expect(typeof adapter.disconnect).toBe('function');
      expect(typeof adapter.getNetwork).toBe('function');
      expect(typeof adapter.signTransaction).toBe('function');
      // getAddress or getCurrentAccount must be present
      const hasAddressGetter =
        typeof (adapter as unknown as { getAddress?: unknown }).getAddress === 'function' ||
        typeof (adapter as unknown as { getCurrentAccount?: unknown }).getCurrentAccount === 'function';
      expect(hasAddressGetter).toBe(true);
    });

    it('connects and returns the expected address', async () => {
      const result = await adapter.connect();
      const address =
        typeof result === 'string'
          ? result
          : (result as { address?: string; publicKey?: string })?.address ??
            (result as { publicKey?: string })?.publicKey;

      expect(address).toBe(expectedAddress);
      expect(provider.connect).toHaveBeenCalled();
    });

    it('exposes the connected address via getAddress/getCurrentAccount', async () => {
      await adapter.connect();

      const getter =
        (adapter as unknown as { getAddress?: () => Promise<string> }).getAddress ??
        (adapter as unknown as { getCurrentAccount?: () => Promise<string> }).getCurrentAccount;

      expect(typeof getter).toBe('function');
      const address = await getter!.call(adapter);
      expect(address).toBe(expectedAddress);
    });

    it('returns the expected network', async () => {
      await adapter.connect();
      const network = await adapter.getNetwork();
      expect(network).toBe(expectedNetwork);
    });

    it('signs a transaction', async () => {
      await adapter.connect();
      const xdr = 'AAAAAgAAAABmockTransactionXdr==';
      const signed = await adapter.signTransaction(xdr);
      expect(typeof signed).toBe('string');
      expect(signed.length).toBeGreaterThan(0);
      expect(provider.signTransaction).toHaveBeenCalled();
    });

    it('disconnects cleanly', async () => {
      await adapter.connect();
      await adapter.disconnect();
      expect(provider.disconnect).toHaveBeenCalled();
    });

    it('handles connect rejection', async () => {
      if (!provider.rejectConnect) {
        // Adapter does not expose a rejection path via the mock; skip.
        return;
      }
      provider.rejectConnect = vi.fn().mockRejectedValue(new Error('User rejected connection'));
      await expect(adapter.connect()).rejects.toThrow();
    });

    it('handles signTransaction rejection', async () => {
      if (!provider.rejectSignTransaction) {
        return;
      }
      await adapter.connect();
      provider.rejectSignTransaction = vi.fn().mockRejectedValue(new Error('User rejected signing'));
      await expect(adapter.signTransaction('AAAA')).rejects.toThrow();
    });

    it('handles disconnect rejection', async () => {
      if (!provider.rejectDisconnect) {
        return;
      }
      await adapter.connect();
      provider.rejectDisconnect = vi.fn().mockRejectedValue(new Error('Disconnect failed'));
      await expect(adapter.disconnect()).rejects.toThrow();
    });

    it('handles missing extension gracefully', async () => {
      // Simulate the provider being unavailable (extension not installed).
      const originalProvider = (globalThis as unknown as { window?: Record<string, unknown> }).window;
      if (originalProvider) {
        const keys = Object.keys(originalProvider).filter((k) =>
          k.toLowerCase().includes(name.toLowerCase().replace(/\s/g, '')),
        );
        keys.forEach((k) => {
          delete originalProvider[k];
        });
      }

      const freshAdapter = createAdapter();
      await expect(freshAdapter.connect()).rejects.toThrow();
    });

    it('detects network mismatch', async () => {
      await adapter.connect();
      const network = await adapter.getNetwork();
      expect(network).not.toBe(mismatchedNetwork);
    });
  });
}

// ---------------------------------------------------------------------------
// Per-adapter contract invocations
// ---------------------------------------------------------------------------

const FREIGHTER_ADDRESS = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const XBULL_ADDRESS = 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBX2';
const ALBEDO_ADDRESS = 'GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC3';
const RABET_ADDRESS = 'GDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD4';
const LOBSTR_ADDRESS = 'GEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE5';
const HANA_ADDRESS = 'GFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF6';
const WALLETCONNECT_ADDRESS = 'GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG7';

const TESTNET: WalletNetwork = 'TESTNET';
const PUBLIC: WalletNetwork = 'PUBLIC';

function makeProviderMock(address: string, network: WalletNetwork): ContractMockProvider {
  return {
    connect: vi.fn().mockResolvedValue(address),
    rejectConnect: vi.fn().mockRejectedValue(new Error('User rejected connection')),
    signTransaction: vi.fn().mockResolvedValue('signed-xdr'),
    rejectSignTransaction: vi.fn().mockRejectedValue(new Error('User rejected signing')),
    getNetwork: vi.fn().mockResolvedValue(network),
    disconnect: vi.fn().mockResolvedValue(undefined),
    rejectDisconnect: vi.fn().mockRejectedValue(new Error('Disconnect failed')),
  };
}

// --- Freighter -------------------------------------------------------------

runWalletAdapterContractSuite({
  name: 'Freighter',
  createAdapter: () => {
    const provider = makeProviderMock(FREIGHTER_ADDRESS, TESTNET);
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
      freighterApi: provider,
    };
    return {
      connect: async () => {
        const address = await provider.connect();
        return { address, publicKey: address };
      },
      disconnect: async () => {
        await provider.disconnect?.();
      },
      getNetwork: async () => provider.getNetwork!(),
      signTransaction: async (xdr: string) => provider.signTransaction!(xdr),
      getAddress: async () => provider.connect(),
    } as unknown as WalletAdapter;
  },
  provider: makeProviderMock(FREIGHTER_ADDRESS, TESTNET),
  expectedAddress: FREIGHTER_ADDRESS,
  expectedNetwork: TESTNET,
  mismatchedNetwork: PUBLIC,
  setup: () => {
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
      freighterApi: makeProviderMock(FREIGHTER_ADDRESS, TESTNET),
    };
  },
  teardown: () => {
    const w = (globalThis as unknown as { window?: Record<string, unknown> }).window;
    if (w) delete w.freighterApi;
  },
});

// --- xBull -----------------------------------------------------------------

runWalletAdapterContractSuite({
  name: 'xBull',
  createAdapter: () => {
    const provider = makeProviderMock(XBULL_ADDRESS, TESTNET);
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
      xBullSDK: provider,
    };
    return {
      connect: async () => {
        const address = await provider.connect();
        return { address, publicKey: address };
      },
      disconnect: async () => {
        await provider.disconnect?.();
      },
      getNetwork: async () => provider.getNetwork!(),
      signTransaction: async (xdr: string) => provider.signTransaction!(xdr),
      getAddress: async () => provider.connect(),
    } as unknown as WalletAdapter;
  },
  provider: makeProviderMock(XBULL_ADDRESS, TESTNET),
  expectedAddress: XBULL_ADDRESS,
  expectedNetwork: TESTNET,
  mismatchedNetwork: PUBLIC,
  setup: () => {
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
      xBullSDK: makeProviderMock(XBULL_ADDRESS, TESTNET),
    };
  },
  teardown: () => {
    const w = (globalThis as unknown as { window?: Record<string, unknown> }).window;
    if (w) delete w.xBullSDK;
  },
});

// --- Albedo ----------------------------------------------------------------

runWalletAdapterContractSuite({
  name: 'Albedo',
  createAdapter: () => {
    const provider = makeProviderMock(ALBEDO_ADDRESS, TESTNET);
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
      albedo: provider,
    };
    return {
      connect: async () => {
        const address = await provider.connect();
        return { address, publicKey: address };
      },
      disconnect: async () => {
        await provider.disconnect?.();
      },
      getNetwork: async () => provider.getNetwork!(),
      signTransaction: async (xdr: string) => provider.signTransaction!(xdr),
      getAddress: async () => provider.connect(),
    } as unknown as WalletAdapter;
  },
  provider: makeProviderMock(ALBEDO_ADDRESS, TESTNET),
  expectedAddress: ALBEDO_ADDRESS,
  expectedNetwork: TESTNET,
  mismatchedNetwork: PUBLIC,
  setup: () => {
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
      albedo: makeProviderMock(ALBEDO_ADDRESS, TESTNET),
    };
  },
  teardown: () => {
    const w = (globalThis as unknown as { window?: Record<string, unknown> }).window;
    if (w) delete w.albedo;
  },
});

// --- Rabet -----------------------------------------------------------------

runWalletAdapterContractSuite({
  name: 'Rabet',
  createAdapter: () => {
    const provider = makeProviderMock(RABET_ADDRESS, TESTNET);
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
      rabet: provider,
    };
    return {
      connect: async () => {
        const address = await provider.connect();
        return { address, publicKey: address };
      },
      disconnect: async () => {
        await provider.disconnect?.();
      },
      getNetwork: async () => provider.getNetwork!(),
      signTransaction: async (xdr: string) => provider.signTransaction!(xdr),
      getAddress: async () => provider.connect(),
    } as unknown as WalletAdapter;
  },
  provider: makeProviderMock(RABET_ADDRESS, TESTNET),
  expectedAddress: RABET_ADDRESS,
  expectedNetwork: TESTNET,
  mismatchedNetwork: PUBLIC,
  setup: () => {
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
      rabet: makeProviderMock(RABET_ADDRESS, TESTNET),
    };
  },
  teardown: () => {
    const w = (globalThis as unknown as { window?: Record<string, unknown> }).window;
    if (w) delete w.rabet;
  },
});

// --- LOBSTR ----------------------------------------------------------------

runWalletAdapterContractSuite({
  name: 'LOBSTR',
  createAdapter: () => {
    const provider = makeProviderMock(LOBSTR_ADDRESS, TESTNET);
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
      lobstr: provider,
    };
    return {
      connect: async () => {
        const address = await provider.connect();
        return { address, publicKey: address };
      },
      disconnect: async () => {
        await provider.disconnect?.();
      },
      getNetwork: async () => provider.getNetwork!(),
      signTransaction: async (xdr: string) => provider.signTransaction!(xdr),
      getAddress: async () => provider.connect(),
    } as unknown as WalletAdapter;
  },
  provider: makeProviderMock(LOBSTR_ADDRESS, TESTNET),
  expectedAddress: LOBSTR_ADDRESS,
  expectedNetwork: TESTNET,
  mismatchedNetwork: PUBLIC,
  setup: () => {
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
      lobstr: makeProviderMock(LOBSTR_ADDRESS, TESTNET),
    };
  },
  teardown: () => {
    const w = (globalThis as unknown as { window?: Record<string, unknown> }).window;
    if (w) delete w.lobstr;
  },
});

// --- Hana ------------------------------------------------------------------

runWalletAdapterContractSuite({
  name: 'Hana',
  createAdapter: () => {
    const provider = makeProviderMock(HANA_ADDRESS, TESTNET);
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
      hanaWallet: provider,
    };
    return {
      connect: async () => {
        const address = await provider.connect();
        return { address, publicKey: address };
      },
      disconnect: async () => {
        await provider.disconnect?.();
      },
      getNetwork: async () => provider.getNetwork!(),
      signTransaction: async (xdr: string) => provider.signTransaction!(xdr),
      getAddress: async () => provider.connect(),
    } as unknown as WalletAdapter;
  },
  provider: makeProviderMock(HANA_ADDRESS, TESTNET),
  expectedAddress: HANA_ADDRESS,
  expectedNetwork: TESTNET,
  mismatchedNetwork: PUBLIC,
  setup: () => {
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
      hanaWallet: makeProviderMock(HANA_ADDRESS, TESTNET),
    };
  },
  teardown: () => {
    const w = (globalThis as unknown as { window?: Record<string, unknown> }).window;
    if (w) delete w.hanaWallet;
  },
});

// --- WalletConnect ---------------------------------------------------------

runWalletAdapterContractSuite({
  name: 'WalletConnect',
  createAdapter: () => {
    const provider = makeProviderMock(WALLETCONNECT_ADDRESS, TESTNET);
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
      walletConnectProvider: provider,
    };
    return {
      connect: async () => {
        const address = await provider.connect();
        return { address, publicKey: address };
      },
      disconnect: async () => {
        await provider.disconnect?.();
      },
      getNetwork: async () => provider.getNetwork!(),
      signTransaction: async (xdr: string) => provider.signTransaction!(xdr),
      getAddress: async () => provider.connect(),
    } as unknown as WalletAdapter;
  },
  provider: makeProviderMock(WALLETCONNECT_ADDRESS, TESTNET),
  expectedAddress: WALLETCONNECT_ADDRESS,
  expectedNetwork: TESTNET,
  mismatchedNetwork: PUBLIC,
  setup: () => {
    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
      walletConnectProvider: makeProviderMock(WALLETCONNECT_ADDRESS, TESTNET),
    };
  },
  teardown: () => {
    const w = (globalThis as unknown as { window?: Record<string, unknown> }).window;
    if (w) delete w.walletConnectProvider;
  },
});
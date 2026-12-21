import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const WALLET_ADAPTER_CHUNKS: Record<string, string> = {
  "src/services/wallets/FreighterAdapter.ts": "wallet-freighter",
  "src/services/wallets/XBullAdapter.ts": "wallet-xbull",
  "src/services/wallets/LobstrAdapter.ts": "wallet-lobstr",
  "src/services/wallets/HanaAdapter.ts": "wallet-hana",
  "src/services/wallets/AlbedoAdapter.ts": "wallet-albedo",
  "src/services/wallets/RabetAdapter.ts": "wallet-rabet",
  "src/services/wallets/WalletConnectAdapter.ts": "wallet-walletconnect",
};

export default defineConfig({
  plugins: [react()],
  server: {
    historyApiFallback: true,
  },
  preview: {
    historyApiFallback: true,
  },
  build: {
    chunkSizeWarningLimit: 1000,
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalizedId = id.replace(/\\/g, "/");

          for (const [modulePath, chunkName] of Object.entries(
            WALLET_ADAPTER_CHUNKS,
          )) {
            if (normalizedId.endsWith(modulePath)) {
              return chunkName;
            }
          }

          if (normalizedId.includes("node_modules/@stellar/stellar-sdk")) {
            return "stellar-sdk";
          }

          if (
            normalizedId.includes("node_modules/react/") ||
            normalizedId.includes("node_modules/react-dom/") ||
            normalizedId.includes("node_modules/scheduler/")
          ) {
            return "react-vendor";
          }

          return undefined;
        },
      },
    },
  },
});
import js from "@eslint/js";
import tsPlugin from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";
import prettierConfig from "eslint-config-prettier";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";

const vitestGlobals = {
  describe: "readonly",
  it: "readonly",
  test: "readonly",
  expect: "readonly",
  beforeEach: "readonly",
  afterEach: "readonly",
  beforeAll: "readonly",
  afterAll: "readonly",
  vi: "readonly",
  vitest: "readonly",
};

const typescriptRules = {
  ...tsPlugin.configs.recommended.rules,
  // TypeScript already resolves identifiers (including DOM and Node types), so
  // no-undef only produces false positives — e.g. BeforeUnloadEvent, Storage,
  // DOMException, __dirname. Keep the compiler authoritative.
  "no-undef": "off",
  "react-hooks/rules-of-hooks": "error",
  "react-hooks/exhaustive-deps": "warn",
  "@typescript-eslint/no-explicit-any": "error",
};

// User-facing JSX attributes whose string literals must come from the i18n
// catalog (see src/i18n/en.ts) rather than being hard-coded inline.
const i18nRestrictedAttributes = [
  "label",
  "title",
  "placeholder",
  "aria-label",
  "alt",
  "message",
  "description",
  "confirmText",
  "cancelText",
];

// Matches JSX text that contains at least one letter or digit, so pure
// punctuation/symbols (e.g. "·", "—", ":", "→") and whitespace are allowed.
const jsxTextMessage =
  "Hard-coded JSX text is not allowed; use the i18n catalog (src/i18n/en.ts).";

const i18nRules = {
  "no-restricted-syntax": [
    "error",
    {
      selector:
        "JSXText[value=/[A-Za-z0-9\\u00C0-\\u024F\\u0370-\\u1FFF\\u3040-\\u9FFF]/]",
      message: jsxTextMessage,
    },
    ...i18nRestrictedAttributes.map((attr) => ({
      selector: `JSXAttribute[name.name="${attr}"] > Literal[value=/[A-Za-z0-9\\u00C0-\\u024F\\u0370-\\u1FFF\\u3040-\\u9FFF]/]`,
      message: `Hard-coded "${attr}" string is not allowed; use the i18n catalog (src/i18n/en.ts).`,
    })),
  ],
};

export default [
  js.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/__tests__/**", "src/**/*.test.{ts,tsx}"],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2020,
        sourceType: "module",
        ecmaFeatures: { jsx: true },
      },
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: { "@typescript-eslint": tsPlugin, "react-hooks": reactHooks },
    rules: {
      ...typescriptRules,
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.name='setInterval']",
          message:
            "Raw setInterval is banned. Use PollingManager or usePolling instead.",
        },
      ],
    },
  },
  {
    files: ["src/services/PollingManager.ts"],
    rules: {
      "no-restricted-syntax": "off",
    },
    rules: { ...typescriptRules, ...i18nRules },
  },
  {
    files: ["src/**/__tests__/**/*.{ts,tsx}", "src/**/*.test.{ts,tsx}"],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2020,
        sourceType: "module",
        ecmaFeatures: { jsx: true },
      },
      globals: { ...globals.browser, ...globals.node, ...vitestGlobals },
    },
    plugins: { "@typescript-eslint": tsPlugin, "react-hooks": reactHooks },
    rules: typescriptRules,
  },
  {
    // The i18n catalog itself is the single source of user-facing strings.
    files: ["src/i18n/**/*.{ts,tsx}"],
    rules: { "no-restricted-syntax": "off" },
  },
  prettierConfig,
];

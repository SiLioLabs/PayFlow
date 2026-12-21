/**
 * Minimal i18n module — no external dependencies.
 *
 * Usage:
 *   const { t } = useTranslation();
 *   t("subscribe.title")                    // → "New Subscription"
 *   t("common.error.prefix", { message })   // → "Error: Insufficient allowance"
 *
 * Missing keys:
 *   In development and test environments `t()` throws a ReferenceError so
 *   missing-key bugs are caught at test time rather than silently falling back
 *   to the raw key. In production it falls back to the key string.
 *
 * Adding a language:
 *   1. Create `src/i18n/<locale>.ts` with the same key set as `en.ts`.
 *   2. Add the entry to CATALOGS below.
 *   3. The LanguageSwitcher component will automatically surface the new locale.
 */
import React, { createContext, useCallback, useContext, useMemo, useState } from "react";
import { en } from "./en";
import { STORAGE_KEYS, storage } from "../services/storage";

// ── Catalog registry ──────────────────────────────────────────────────────────

type Catalog = Record<string, string>;

const CATALOGS: Record<string, Catalog> = {
  en,
};

export type LocaleCode = keyof typeof CATALOGS;

/** Every valid translation key, derived from the English catalog. */
export type TranslationKey = keyof typeof en & string;

/** Interpolation variables, e.g. `{ name: "Ada" }` for `"Hello {name}"`. */
export type TranslationVars = Record<string, string | number>;

/**
 * Options accepted as the second argument of `t()`.
 * - `count` enables plural selection (`key_one` / `key_other`).
 * - Any other entries are used as `{placeholder}` interpolation variables.
 */
export type TranslationOptions = TranslationVars & { count?: number };

export const SUPPORTED_LOCALES: { code: LocaleCode; label: string }[] = [
  { code: "en", label: "English" },
];

// ── Missing-key policy ────────────────────────────────────────────────────────

/**
 * Throw on missing keys in non-production environments so tests catch gaps.
 * In production fall back to the key itself — never crash a live user.
 */
function missingKey(key: string, locale: string): string {
  const isProd =
    typeof process !== "undefined" &&
    (process.env as Record<string, string>).NODE_ENV === "production";
  if (!isProd) {
    throw new ReferenceError(
      `[i18n] Missing translation key "${key}" for locale "${locale}". ` +
        `Add it to src/i18n/${locale}.ts.`,
    );
  }
  return key;
}

// ── Translation function ──────────────────────────────────────────────────────

/**
 * Resolve `key` from `catalog`, interpolating any `{placeholder}` tokens.
 * Throws in dev/test when a key is absent.
 *
 * Plural support: when `vars.count` is provided, the catalog is probed for
 * `key_one` (count === 1) or `key_other` (any other count) before falling back
 * to the bare `key`. The `count` variable is also available for interpolation.
 */
export function translateWith(
  catalog: Catalog,
  locale: string,
  key: string,
  vars?: TranslationVars,
): string {
  let resolvedKey = key;
  if (vars && typeof vars.count === "number") {
    const pluralKey = vars.count === 1 ? `${key}_one` : `${key}_other`;
    if (pluralKey in catalog) resolvedKey = pluralKey;
  }

  const template =
    resolvedKey in catalog ? catalog[resolvedKey] : missingKey(key, locale);
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name) => {
    const value = vars[name];
    return value === undefined ? `{${name}}` : String(value);
  });
}

// ── Context ───────────────────────────────────────────────────────────────────

interface I18nContextValue {
  locale: LocaleCode;
  setLocale: (locale: LocaleCode) => void;
  t: (key: TranslationKey, vars?: TranslationOptions) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

// ── Provider ──────────────────────────────────────────────────────────────────

interface I18nProviderProps {
  children: React.ReactNode;
  /** Override the initial locale (useful in tests). Defaults to "en". */
  initialLocale?: LocaleCode;
}

export function I18nProvider({ children, initialLocale = "en" }: I18nProviderProps) {
  const [locale, setLocaleState] = useState<LocaleCode>(() => {
    const stored = storage.get<LocaleCode>(STORAGE_KEYS.LOCALE);
    return stored && stored in CATALOGS ? stored : initialLocale;
  });

  const setLocale = useCallback((next: LocaleCode) => {
    setLocaleState(next);
    storage.set(STORAGE_KEYS.LOCALE, next);
  }, []);

  const t = useCallback(
    (key: TranslationKey, vars?: TranslationOptions) => {
      const catalog = CATALOGS[locale] ?? CATALOGS["en"];
      return translateWith(catalog, locale, key, vars);
    },
    [locale],
  );

  const value = useMemo(() => ({ locale, setLocale, t }), [locale, t]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
>>>> End of Search

<<<<<<< SEARCH
export function useTranslation(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    // Fallback when used outside a provider (e.g. in tests that render
    // components without I18nProvider). Returns the English catalog directly
    // so individual component tests don't need to wrap with I18nProvider.
    const fallbackT = (key: string, vars?: Record<string, string>) =>
      translateWith(en, "en", key, vars);
    return {
      locale: "en",
      setLocale: () => {},
      t: fallbackT,
    };
  }
  return ctx;
}
=======
const FALLBACK_VALUE: I18nContextValue = {
  locale: "en",
  setLocale: () => {},
  t: (key: TranslationKey, vars?: TranslationOptions) =>
    translateWith(en, "en", key, vars),
};

export function useTranslation(): I18nContextValue {
  const ctx = useContext(I18nContext);
  // Fallback when used outside a provider (e.g. in tests that render
  // components without I18nProvider). Returns the English catalog directly
  // so individual component tests don't need to wrap with I18nProvider.
  return ctx ?? FALLBACK_VALUE;
}

/** Alias for `useTranslation` — preferred name in newer components. */
export const useI18n = useTranslation;

// ── Hook ──────────────────────────────────────────────────────────────────────

export function useTranslation(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    // Fallback when used outside a provider (e.g. in tests that render
    // components without I18nProvider). Returns the English catalog directly
    // so individual component tests don't need to wrap with I18nProvider.
    const fallbackT = (key: string, vars?: Record<string, string>) =>
      translateWith(en, "en", key, vars);
    return {
      locale: "en",
      setLocale: () => {},
      t: fallbackT,
    };
  }
  return ctx;
}

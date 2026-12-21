/**
 * LanguageSwitcher — renders a `<select>` that lets the user switch the UI
 * language at runtime.
 *
 * Supported locales are discovered from the SUPPORTED_LOCALES export in
 * `src/i18n/index.tsx`; adding a new locale there is sufficient to surface it
 * here automatically.
 *
 * Locale persistence is handled through the typed, versioned storage helper
 * (`src/services/storage.ts`) using the registered `locale` key, so no direct
 * `localStorage` access happens in this component.
 */
import React from "react";
import { useTranslation, SUPPORTED_LOCALES, type LocaleCode } from "../i18n";
import { storage, STORAGE_KEYS } from "../services/storage";

export default function LanguageSwitcher() {
  const { locale, setLocale, t } = useTranslation();

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const next = e.target.value as LocaleCode;
    setLocale(next);
    try {
      storage.set(STORAGE_KEYS.locale, next);
    } catch {
      // Persistence is best-effort; the in-memory locale still updates.
    }
  };

  if (SUPPORTED_LOCALES.length <= 1) {
    // Don't render a switcher when only one locale is registered.
    return null;
  }

  return (
    <select
      data-testid="language-switcher"
      aria-label={t("common.language.select")}
      value={locale}
      onChange={handleChange}
      className="language-switcher"
    >
      {SUPPORTED_LOCALES.map(({ code, label }) => (
        <option key={code} value={code}>
          {label}
        </option>
      ))}
    </select>
  );
}
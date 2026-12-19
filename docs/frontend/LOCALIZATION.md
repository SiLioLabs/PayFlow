# Frontend Localization Guide

PayFlow uses a lightweight, zero-dependency i18n module in [`frontend/src/i18n/index.tsx`](../../frontend/src/i18n/index.tsx) with [`frontend/src/i18n/en.ts`](../../frontend/src/i18n/en.ts) as the canonical English catalogue.

## Catalogue Format and Key Naming

- Each locale is a plain `Record<string, string>` object exported from `frontend/src/i18n/<locale>.ts`.
- Keys use a namespaced dot-path convention: `<area>.<specific>` (for example, `subscribe.title` or `common.error.prefix`).
- Interpolation uses `{placeholder}` tokens, resolved by `translateWith()` / `t(key, vars)`. Unmatched placeholders are preserved verbatim as `{name}`.

## Missing-Key Fallback

In development and test environments (`NODE_ENV !== "production"`), `missingKey()` throws a `ReferenceError` so missing keys are caught immediately during testing. In production (`NODE_ENV === "production"`), `missingKey()` returns the raw `key` string so live users never see a crash.

## Adding a Second Locale (Worked Example: `es`)

1. **Create the catalogue file** `frontend/src/i18n/es.ts` with the exact same key set as `en.ts`:
   ```ts
   export const es: Record<string, string> = {
     "subscribe.title": "Nueva suscripción",
     "subscribe.merchant.label": "Dirección del comercio",
     "subscribe.merchant.placeholder": "G…",
     // ...all remaining keys from en.ts
   };
   ```
2. **Register the locale** in `frontend/src/i18n/index.tsx`:
   ```ts
   import { es } from "./es";

   const CATALOGS: Record<string, Catalog> = {
     en,
     es,
   };

   export const SUPPORTED_LOCALES: { code: LocaleCode; label: string }[] = [
     { code: "en", label: "English" },
     { code: "es", label: "Español" },
   ];
   ```
   The `LanguageSwitcher` component reads `SUPPORTED_LOCALES` and automatically surfaces the new locale.

## Plurals, Dates, and Formatting Helpers

- **Plurals:** `translateWith()` does not implement ICU plural rules; define separate keys (e.g. `<area>.singular` / `<area>.plural`) or pass pre-formatted counts when needed.
- **Dates & numbers:** Use `Intl.DateTimeFormat` and `Intl.NumberFormat` with the active `locale` from `useTranslation()` rather than hardcoding `en-US`.

## Review Checklist

- [ ] `frontend/src/i18n/<locale>.ts` contains every key present in `en.ts`.
- [ ] All `{placeholder}` names match `en.ts` exactly.
- [ ] The locale is registered in both `CATALOGS` and `SUPPORTED_LOCALES` in `frontend/src/i18n/index.tsx`.
- [ ] `frontend/src/utils/i18n.test.ts` passes with no missing-key errors.

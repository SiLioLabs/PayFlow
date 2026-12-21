import React, { useRef, useState, useCallback } from "react";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useFocusTrap } from "../hooks/useFocusTrap";
import {
  validateAddressBookEntry,
  isValidEd25519Address,
} from "../utils/addressValidation";
import { STORAGE_KEYS } from "../services/storage";
import { MAX_ADDRESS_BOOK_ENTRIES } from "../constants";
import { useI18n } from "../i18n";
import ConfirmModal from "./ConfirmModal";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface AddressEntry {
  name: string;
  address: string;
}

interface Props {
  /** Called when the user selects an entry; receives the Stellar address. */
  onSelect: (address: string) => void;
  /** Called when the user closes the modal without selecting. */
  onClose: () => void;
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function AddressBook({ onSelect, onClose }: Props) {
  const [entries, setEntries] = useLocalStorage<AddressEntry[]>(
    STORAGE_KEYS.addressBook,
    []
  );
  const { t } = useI18n();
  const [entries, setEntries] = useLocalStorage<AddressEntry[]>(STORAGE_KEY, []);

  // Search / filter
  const [query, setQuery] = useState("");

  // Add-entry form
  const [newName, setNewName] = useState("");
  const [newAddress, setNewAddress] = useState("");
  const [addError, setAddError] = useState<string | null>(null);

  // Delete confirmation
  const [pendingDelete, setPendingDelete] = useState<number | null>(null);

  // Import / export state
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Modal focus trap
  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, true, onClose);

  // ── Derived ──────────────────────────────────────────────────────────────

  const filtered = entries.filter(
    (e) =>
      e.name.toLowerCase().includes(query.toLowerCase()) ||
      e.address.toLowerCase().includes(query.toLowerCase())
  );

  const atCap = entries.length >= MAX_ADDRESS_BOOK_ENTRIES;

  // ── Handlers ─────────────────────────────────────────────────────────────

  const handleAdd = useCallback(() => {
    setAddError(null);
    const trimmedName = newName.trim();
    const trimmedAddress = newAddress.trim();

    const validation = validateAddressBookEntry(trimmedName, trimmedAddress);
    if (!validation.valid) {
      setAddError(validation.error);
      return;
    }
    if (entries.length >= MAX_ADDRESS_BOOK_ENTRIES) {
      setAddError(
        t("addressBook.fullError", { max: MAX_ADDRESS_BOOK_ENTRIES })
      );
      return;
    }

    const ok = setEntries([
      ...entries,
      { name: trimmedName, address: trimmedAddress },
    ]);
    if (!ok) {
      setAddError(t("addressBook.storageFullError"));
      return;
    }
    setNewName("");
    setNewAddress("");
  }, [newName, newAddress, entries, setEntries, t]);

  const handleDeleteConfirmed = useCallback(() => {
    if (pendingDelete === null) return;
    const updated = entries.filter((_, i) => i !== pendingDelete);
    setEntries(updated);
    setPendingDelete(null);
  }, [pendingDelete, entries, setEntries]);

  const handleSelect = useCallback(
    (address: string) => {
      onSelect(address);
      onClose();
    },
    [onSelect, onClose]
  );

  // ── Import / Export ───────────────────────────────────────────────────────

  const handleExport = useCallback(() => {
    const json = JSON.stringify(entries, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "payflow-address-book.json";
    a.click();
    URL.revokeObjectURL(url);
  }, [entries]);

  const handleImportClick = useCallback(() => {
    setImportError(null);
    fileInputRef.current?.click();
  }, []);

  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      // Reset file input so the same file can be re-imported if desired
      e.target.value = "";

      const reader = new FileReader();
      reader.onload = (evt) => {
        setImportError(null);
        const text = evt.target?.result as string;

        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          setImportError(t("addressBook.invalidJsonError"));
          return;
        }

        if (!Array.isArray(parsed)) {
          setImportError(t("addressBook.expectedArrayError"));
          return;
        }

        const valid: AddressEntry[] = [];
        const skipped: number[] = [];

        parsed.forEach((item: unknown, idx: number) => {
          if (
            typeof item === "object" &&
            item !== null &&
            "name" in item &&
            "address" in item &&
            typeof (item as Record<string, unknown>).name === "string" &&
            typeof (item as Record<string, unknown>).address === "string" &&
            isValidEd25519Address((item as AddressEntry).address)
          ) {
            valid.push({
              name: ((item as AddressEntry).name as string).trim(),
              address: (item as AddressEntry).address as string,
            });
          } else {
            skipped.push(idx + 1);
          }
        });

        if (valid.length === 0) {
          setImportError(t("addressBook.noValidEntriesError"));
          return;
        }

        // Reject atomically if the import would exceed the cap — no partial
        // imports, so the persisted store never contains a truncated subset.
        if (entries.length + valid.length > MAX_ADDRESS_BOOK_ENTRIES) {
          setImportError(
            t("addressBook.importCapError", {
              count: valid.length,
              max: MAX_ADDRESS_BOOK_ENTRIES,
              current: entries.length,
            })
          );
          return;
        }

        const ok = setEntries([...entries, ...valid]);
        if (!ok) {
          setImportError(t("addressBook.importStorageFullError"));
          return;
        }

        if (skipped.length > 0) {
          setImportError(
            t("addressBook.importPartialSuccess", {
              imported: valid.length,
              skipped: skipped.length,
            })
          );
        }
      };

      reader.readAsText(file);
    },
    [entries, setEntries, t]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleAdd();
      }
    },
    [handleAdd]
  );

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <>
      <div className="modal-overlay" onClick={onClose} role="presentation">
        <div
          ref={modalRef}
          className="modal-card card address-book-modal"
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-labelledby="address-book-title"
        >
          {/* ── Header ── */}
          <div className="address-book__header flex-between">
            <h3 id="address-book-title" className="address-book__title">
              {t("addressBook.title")}
              {entries.length > 0 && (
                <span className="text-sm text-muted" style={{ marginLeft: "0.5rem" }}>
                  ({entries.length}/{MAX_ADDRESS_BOOK_ENTRIES})
                </span>
              )}
            </h3>
            <button
              className="btn-icon address-book__close"
              aria-label={t("addressBook.closeAriaLabel")}
              onClick={onClose}
            >
              ✕
            </button>
          </div>

          {/* ── Search ── */}
          <div className="form-group address-book__search">
            <label htmlFor="address-book-search" className="sr-only">
              {t("addressBook.searchLabel")}
            </label>
            <input
              id="address-book-search"
              type="search"
              placeholder={t("addressBook.searchPlaceholder")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={t("addressBook.searchAriaLabel")}
              className="address-book__search-input"
            />
          </div>

          {/* ── Entries List ── */}
          <ul
            className="address-book__list"
            aria-label={t("addressBook.listAriaLabel")}
            aria-live="polite"
          >
            {filtered.length === 0 ? (
              <li className="address-book__empty text-muted">
                {entries.length === 0
                  ? t("addressBook.emptyState")
                  : t("addressBook.noResults")}
              </li>
            ) : (
              filtered.map((entry, idx) => {
                // Find the true index in entries for deletion
                const trueIdx = entries.indexOf(entry);
                return (
                  <li key={`${entry.address}-${idx}`} className="address-book__entry">
                    <div className="address-book__entry-info">
                      <span className="address-book__entry-name">{entry.name}</span>
                      <span className="address-book__entry-address text-mono text-sm text-muted">
                        {entry.address.slice(0, 8)}…{entry.address.slice(-6)}
                      </span>
                    </div>
                    <div className="address-book__entry-actions">
                      <button
                        className="btn-secondary btn-sm"
                        onClick={() => handleSelect(entry.address)}
                        aria-label={t("addressBook.selectAriaLabel", { name: entry.name })}
                      >
                        {t("addressBook.select")}
                      </button>
                      <button
                        className="btn-danger btn-sm"
                        onClick={() => setPendingDelete(trueIdx)}
                        aria-label={t("addressBook.deleteAriaLabel", { name: entry.name })}
                      >
                        {t("addressBook.delete")}
                      </button>
                    </div>
                  </li>
                );
              })
            )}
          </ul>

          {/* ── Add Entry Form ── */}
          <fieldset className="address-book__add-form">
            <legend className="form-label">{t("addressBook.addNewEntry")}</legend>
            <div className="address-book__add-row">
              <div className="form-group address-book__add-name">
                <label htmlFor="address-book-new-name" className="sr-only">
                  {t("addressBook.nameLabel")}
                </label>
                <input
                  id="address-book-new-name"
                  type="text"
                  placeholder={t("addressBook.namePlaceholder")}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={handleKeyDown}
                  aria-label={t("addressBook.newNameAriaLabel")}
                />
              </div>
              <div className="form-group address-book__add-address">
                <label htmlFor="address-book-new-address" className="sr-only">
                  {t("addressBook.addressLabel")}
                </label>
                <input
                  id="address-book-new-address"
                  type="text"
                  placeholder={t("addressBook.addressPlaceholder")}
                  value={newAddress}
                  onChange={(e) => setNewAddress(e.target.value)}
                  onKeyDown={handleKeyDown}
                  aria-label={t("addressBook.newAddressAriaLabel")}
                />
              </div>
              <button
                type="button"
                className="btn-primary btn-sm address-book__add-btn"
                onClick={handleAdd}
                aria-label={t("addressBook.addAriaLabel")}
              >
                {t("addressBook.add")}
              </button>
            </div>
            {addError && (
              <p className="text-error address-book__add-error" role="alert">
                {addError}
              </p>
            )}
            {atCap && !addError && (
              <p className="text-muted text-sm" role="status">
                {t("addressBook.atCap", { max: MAX_ADDRESS_BOOK_ENTRIES })}
              </p>
            )}
          </fieldset>

          {/* ── Import / Export ── */}
          <div className="address-book__io modal-actions">
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={handleExport}
              aria-label={t("addressBook.exportAriaLabel")}
              disabled={entries.length === 0}
            >
              {t("addressBook.exportJson")}
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={handleImportClick}
              aria-label={t("addressBook.importAriaLabel")}
            >
              {t("addressBook.importJson")}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              className="sr-only"
              aria-hidden="true"
              tabIndex={-1}
            />
          </div>
          {importError && (
            <p
              className="text-sm address-book__import-status"
              role="status"
              aria-live="polite"
              style={{
                color: importError.startsWith(t("addressBook.importedPrefix"))
                  ? "var(--color-success)"
                  : "var(--color-danger)",
              }}
            >
              {importError}
            </p>
          )}
        </div>
      </div>

      {/* ── Delete Confirmation ── */}
      {pendingDelete !== null && (
        <ConfirmModal
          message={t("addressBook.deleteConfirm", {
            name: entries[pendingDelete]?.name ?? "",
          })}
          onConfirm={handleDeleteConfirmed}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </>
  );
}
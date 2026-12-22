import { useEffect, useRef, useState } from 'react';

interface AutoSaveOptions<T> {
  storageKey: string;
  data: T;
  enabled?: boolean;
  interval?: number;
  /**
   * @deprecated walletAddress is no longer written to storage or used for
   * draft isolation. All drafts share the same sessionStorage key. Passing
   * this option has no effect; callers that relied on per-wallet isolation
   * must either namespace `storageKey` themselves or remove this option.
   */
  walletAddress?: string;
  /**
   * Saved data older than this (ms) is treated as if it were never saved:
   * it's discarded from sessionStorage and neither `hasSavedData` nor
   * `restoreSavedData()` will surface it. Defaults to 3_600_000 ms (1 hour).
   */
  expiryMs?: number;
  /**
   * Decides whether `data` is worth saving. Defaults to "any field is
   * non-empty". Forms whose fields have non-empty defaults (e.g. a preselected
   * dropdown) should pass a stricter check so untouched forms aren't saved.
   */
  shouldSave?: (data: T) => boolean;
}

interface SavedData<T> {
  data: T;
  /** Unix timestamp (ms) after which the draft is considered stale. */
  expiresAt: number;
}

/** How long after the last data change before showing the indicator (ms). */
const DRAFT_SAVED_DEBOUNCE_MS = 1000;

/** How long the indicator stays visible before fading out (ms). */
const DRAFT_SAVED_VISIBLE_MS = 3000;

/** Default TTL: 1 hour in ms. */
const DEFAULT_EXPIRY_MS = 3_600_000;

/**
 * True when a saved draft must not be restored: it has no valid `expiresAt`,
 * the expiry has passed, or `expiresAt` lies further in the future than one
 * TTL from now (a tampered entry or one written with a longer TTL). This keeps
 * the restore prompt limited to drafts saved within the last `expiryMs`.
 */
export function isDraftExpired(
  parsed: { expiresAt?: unknown },
  expiryMs: number = DEFAULT_EXPIRY_MS
): boolean {
  if (!expiryMs) return false;
  const { expiresAt } = parsed;
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return true;
  const now = Date.now();
  return now > expiresAt || expiresAt - now > expiryMs;
}

function hasAnyValue<T extends object>(data: T): boolean {
  return Object.values(data).some((value) => {
    if (typeof value === 'string') return value.trim().length > 0;
    if (typeof value === 'number') return true;
    return Boolean(value);
  });
}

/**
 * Reads the draft stored under `storageKey`, removing it when it is expired
 * or unreadable. Returns null when there is no usable draft.
 */
function readDraft<T>(storageKey: string, expiryMs: number): SavedData<T> | null {
  const saved = sessionStorage.getItem(storageKey);
  if (!saved) return null;
  try {
    const parsed = JSON.parse(saved) as SavedData<T>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !('data' in parsed) ||
      isDraftExpired(parsed, expiryMs)
    ) {
      sessionStorage.removeItem(storageKey);
      return null;
    }
    return parsed;
  } catch {
    sessionStorage.removeItem(storageKey);
    return null;
  }
}

/**
 * Earlier versions persisted drafts (including the wallet address) to
 * localStorage with no expiry (#493). Remove any such leftover entry so it
 * doesn't outlive the browser session.
 */
function removeLegacyLocalDraft(storageKey: string): void {
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // Storage may be unavailable (privacy mode, disabled cookies) — nothing to clean.
  }
}

export function useFormAutoSave<T extends object>({
  storageKey,
  data,
  enabled = true,
  interval = 5000,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  walletAddress: _walletAddress,
  expiryMs = DEFAULT_EXPIRY_MS,
  shouldSave = hasAnyValue,
}: AutoSaveOptions<T>) {
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const [hasSavedData, setHasSavedData] = useState(false);
  /** True while the "Draft saved" indicator should be visible. */
  const [draftSaved, setDraftSaved] = useState(false);

  // Ref to hold the debounce timer ID so we can cancel it on re-runs.
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep the latest predicate in a ref so an inline function doesn't restart
  // the save interval on every render.
  const shouldSaveRef = useRef(shouldSave);
  shouldSaveRef.current = shouldSave;

  // Check for saved data on mount; drop expired drafts and legacy copies.
  useEffect(() => {
    removeLegacyLocalDraft(storageKey);
    setHasSavedData(readDraft<T>(storageKey, expiryMs) !== null);
  }, [storageKey, expiryMs]);

  // Auto-save on interval
  useEffect(() => {
    if (!enabled) return;
    if (!shouldSaveRef.current(data)) return;

    const interval_id = setInterval(() => {
      const saveData: SavedData<T> = {
        data,
        expiresAt: Date.now() + expiryMs,
      };
      sessionStorage.setItem(storageKey, JSON.stringify(saveData));
      setLastSaved(new Date());
    }, interval);

    return () => clearInterval(interval_id);
  }, [data, enabled, interval, storageKey, expiryMs]);

  // Debounced "Draft saved" indicator —
  // shows 1 s after the last change to `data`.
  useEffect(() => {
    if (!enabled) return;
    if (!shouldSaveRef.current(data)) return;

    // Cancel any pending debounce from a previous render
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      setDraftSaved(true);
      debounceTimerRef.current = null;
    }, DRAFT_SAVED_DEBOUNCE_MS);

    return () => {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [data, enabled]);

  // Fade-out timer — fires 3 s after the indicator becomes visible.
  useEffect(() => {
    if (!draftSaved) return;

    const fadeId = setTimeout(() => {
      setDraftSaved(false);
    }, DRAFT_SAVED_VISIBLE_MS);

    return () => clearTimeout(fadeId);
  }, [draftSaved]);

  const restoreSavedData = (): T | null => {
    // Re-check expiry at click time: the prompt may have been open for a while.
    const draft = readDraft<T>(storageKey, expiryMs);
    setHasSavedData(false);
    return draft ? draft.data : null;
  };

  /** Hide the restore prompt and discard the stored draft. */
  const dismissSavedData = () => {
    sessionStorage.removeItem(storageKey);
    setHasSavedData(false);
  };

  const clearSavedData = () => {
    sessionStorage.removeItem(storageKey);
    setHasSavedData(false);
    setLastSaved(null);
    setDraftSaved(false);
  };

  return {
    lastSaved,
    hasSavedData,
    draftSaved,
    restoreSavedData,
    dismissSavedData,
    clearSavedData,
  };
}

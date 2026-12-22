/**
 * Central localStorage helper (Issue #1729).
 *
 * All app state is stored under a namespaced key (`stellarkraal.<key>`).
 * Keys are classified as either user-scoped (cleared on wallet disconnect)
 * or preference-scoped (preserved across disconnects, e.g. theme).
 */

export const STORAGE_NAMESPACE = "stellarkraal";

/** Keys that survive a wallet disconnect. */
export const PREFERENCE_KEYS = [
  "theme",
  "locale",
  "density",
  "toast_position",
  "currency",
  "currency_enabled",
  "admin_sidebar_collapsed",
  "pwa_install_dismissed",
  "install_dismissed",
  "whats_new_version",
] as const;

/** Keys holding user-scoped state; cleared on wallet disconnect. */
export const USER_SCOPED_KEYS = [
  "wallet",
  "freighter_public_key",
  "auth_token",
  "notifications",
  "onboarding_completed",
  "onboarding_checklist",
  "collateral_form",
  "loan_wizard_state",
  "liquidation_warning_dismissed",
] as const;

export type PreferenceKey = (typeof PREFERENCE_KEYS)[number];
export type UserScopedKey = (typeof USER_SCOPED_KEYS)[number];
export type StorageKey = PreferenceKey | UserScopedKey;

export function namespacedKey(key: string): string {
  return `${STORAGE_NAMESPACE}.${key}`;
}

function getStore(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function getItem(key: StorageKey): string | null {
  const store = getStore();
  if (!store) return null;
  try {
    return store.getItem(namespacedKey(key));
  } catch {
    return null;
  }
}

export function setItem(key: StorageKey, value: string): void {
  const store = getStore();
  if (!store) return;
  try {
    store.setItem(namespacedKey(key), value);
  } catch {
    // Storage may be unavailable (private mode / quota); ignore.
  }
}

export function removeItem(key: StorageKey): void {
  const store = getStore();
  if (!store) return;
  try {
    store.removeItem(namespacedKey(key));
  } catch {
    // ignore
  }
}

export function getJSON<T>(key: StorageKey, fallback: T): T {
  const raw = getItem(key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function setJSON(key: StorageKey, value: unknown): void {
  try {
    setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

/**
 * Clear every user-scoped key. Preference keys (theme, locale, density, …)
 * are left untouched.
 */
export function clearUserScopedStorage(): void {
  for (const key of USER_SCOPED_KEYS) {
    removeItem(key);
  }
}

export const storage = {
  getItem,
  setItem,
  removeItem,
  getJSON,
  setJSON,
  clearUserScopedStorage,
  namespacedKey,
};

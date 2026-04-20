import { api } from "./api";
import { getCachedUser } from "./userCache";

export interface ContactOverride {
  customFirstName?: string | null;
  customLastName?: string | null;
  customAvatarUrl?: string | null;
  note?: string | null;
  showPhone?: boolean;
}

const cache = new Map<number, ContactOverride>();
const listeners = new Set<() => void>();
let loaded = false;
let loading: Promise<void> | null = null;

function notify() {
  listeners.forEach(l => {
    try { l(); } catch {}
  });
}

/** Public bump used by socket handlers when cached user data updates. */
export function notifyUserDisplayChanged() {
  notify();
}

export function subscribeContactOverrides(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function getContactOverride(userId: number): ContactOverride | null {
  if (!userId) return null;
  return cache.get(userId) || null;
}

export function isContactCached(userId: number): boolean {
  return cache.has(userId);
}

export function setContactOverrideLocal(userId: number, override: ContactOverride) {
  cache.set(userId, {
    customFirstName: override.customFirstName ?? null,
    customLastName: override.customLastName ?? null,
    customAvatarUrl: override.customAvatarUrl ?? null,
    note: override.note ?? null,
    showPhone: override.showPhone ?? true,
  });
  notify();
}

export function removeContactOverride(userId: number) {
  if (cache.delete(userId)) notify();
}

export function clearContactOverrides() {
  cache.clear();
  loaded = false;
  notify();
}

export async function loadContactOverrides(force = false): Promise<void> {
  if (loaded && !force) return;
  if (loading) return loading;
  loading = (async () => {
    try {
      const contacts = await api.get<any[]>("/contacts");
      cache.clear();
      if (Array.isArray(contacts)) {
        for (const c of contacts) {
          const uid = c.contactUserId ?? c.user?.id;
          if (!uid) continue;
          cache.set(uid, {
            customFirstName: c.customFirstName ?? null,
            customLastName: c.customLastName ?? null,
            customAvatarUrl: c.customAvatarUrl ?? null,
            note: c.note ?? null,
            showPhone: c.showPhone ?? true,
          });
        }
      }
      loaded = true;
      notify();
    } catch {
      // Ignore — will retry on next call
    } finally {
      loading = null;
    }
  })();
  return loading;
}

/** Returns the displayed first/last names for a user, applying contact override if any. */
export function getDisplayNameParts(user: { id?: number; firstName?: string | null; lastName?: string | null } | null | undefined) {
  const cached = user?.id ? getCachedUser(user.id) : null;
  const baseFirst = (cached?.firstName ?? user?.firstName) || "";
  const baseLast = (cached?.lastName ?? user?.lastName) || "";
  if (!user?.id) return { firstName: baseFirst, lastName: baseLast };
  const ov = cache.get(user.id);
  if (!ov) return { firstName: baseFirst, lastName: baseLast };
  return {
    firstName: ov.customFirstName || baseFirst,
    lastName: ov.customLastName != null ? ov.customLastName : baseLast,
  };
}

/** Returns full display name (first + last) for a user, applying contact override. */
export function getDisplayName(user: { id?: number; firstName?: string | null; lastName?: string | null } | null | undefined): string {
  const { firstName, lastName } = getDisplayNameParts(user);
  return `${firstName}${lastName ? " " + lastName : ""}`.trim();
}

/** Returns avatar URL with contact custom-avatar override applied (raw path, not yet resolved with getMediaUrl). */
export function getDisplayAvatarUrl(user: { id?: number; avatarUrl?: string | null } | null | undefined): string | null {
  if (!user) return null;
  if (user.id) {
    const ov = cache.get(user.id);
    if (ov?.customAvatarUrl) return ov.customAvatarUrl;
    const cached = getCachedUser(user.id);
    if (cached?.avatarUrl !== undefined && cached?.avatarUrl !== null) return cached.avatarUrl;
  }
  return user.avatarUrl || null;
}

/** Returns a copy of the user with overrides applied to firstName/lastName/avatarUrl. */
export function applyContactOverride<T extends { id?: number; firstName?: string | null; lastName?: string | null; avatarUrl?: string | null }>(
  user: T | null | undefined,
): T | null | undefined {
  if (!user || !user.id) return user;
  const ov = cache.get(user.id);
  if (!ov) return user;
  return {
    ...user,
    firstName: ov.customFirstName || user.firstName,
    lastName: ov.customLastName != null ? ov.customLastName : user.lastName,
    avatarUrl: ov.customAvatarUrl || user.avatarUrl,
  };
}

/** Account-scoped, disposable UI caches. Never includes device or cryptographic keys. */
import type { Message } from '@hive/shared';
import type { ChatMessage } from './use-channel-messages';

export type CachedMessageList = { messages: ChatMessage[]; parent: Message | null; hasOlder: boolean };
export const messageCache = new Map<string, CachedMessageList>();
export const homeSnapshotKey = (userId: string) => `hive:home-cache:v2:${userId}`;

const legacyHomePrefix = 'hive:home-cache:v1:';
const homePrefix = 'hive:home-cache:v2:';
const historyPrefix = 'hive:messages:v1:';

/** Drop only disposable caches from other sessions, or all such caches on logout.
 * Same-account refresh retains current cache; legacy Home results are never reused. */
export function purgeSessionCaches(keepUserId: string | null) {
  for (const key of messageCache.keys()) {
    if (!keepUserId || !key.startsWith(`${keepUserId}:`)) messageCache.delete(key);
  }
  if (typeof window === 'undefined') return;
  try {
    const keys = Object.keys(sessionStorage);
    for (const key of keys) {
      if (key.startsWith(legacyHomePrefix) ||
          (key.startsWith(homePrefix) && (!keepUserId || key !== homeSnapshotKey(keepUserId))) ||
          (key.startsWith(historyPrefix) && (!keepUserId || !key.startsWith(`${historyPrefix}${keepUserId}:`)))) {
        sessionStorage.removeItem(key);
      }
    }
  } catch { /* browser storage may be disabled */ }
}

export interface SyncResult {
  success: boolean;
  synced: number;
  skipped?: boolean;
  reason?: string;
  retry_after_ms?: number;
  message?: string;
  error?: string;
}

export const SYNC_INTERVAL_MS = 15_000;

// One request in flight per app instance; the backend lease coordinates all clients.
export function createSyncCoordinator(invoke: () => Promise<SyncResult>, now = Date.now) {
  let inFlight: Promise<SyncResult> | null = null;
  let nextAllowedAt = 0;
  let failures = 0;
  return {
    request(): Promise<SyncResult> {
      if (inFlight) return inFlight;
      if (now() < nextAllowedAt) {
        return Promise.resolve({ success: true, synced: 0, skipped: true,
          reason: 'recent_sync', retry_after_ms: nextAllowedAt - now(),
          message: 'La sincronización ya está actualizada.' });
      }
      inFlight = Promise.resolve().then(invoke).then((result) => {
        if (!result.success) throw new Error(result.error || 'Error al sincronizar');
        failures = 0;
        nextAllowedAt = now() + Math.max(SYNC_INTERVAL_MS, result.retry_after_ms ?? 0);
        return result;
      }).catch((error: unknown) => {
        failures += 1;
        nextAllowedAt = now() + Math.min(SYNC_INTERVAL_MS * 2 ** (failures - 1), 120_000);
        throw error;
      }).finally(() => { inFlight = null; });
      return inFlight;
    },
    delay: () => Math.max(SYNC_INTERVAL_MS, nextAllowedAt - now()),
  };
}
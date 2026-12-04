import { supabase } from '@/integrations/supabase/client';
import { createSyncCoordinator, type SyncResult } from './tracksolidCoordinator';

const coordinator = createSyncCoordinator(async () => {
  const { data, error } = await supabase.functions.invoke('sync-tracksolid', { method: 'POST' });
  if (error) throw error;
  if (!data || typeof data.success !== 'boolean') throw new Error('Respuesta GPS inválida');
  return data as SyncResult;
});

export const syncTracksolid = () => coordinator.request();

let subscribers = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const isVisible = () => document.visibilityState !== 'hidden';

async function tick() {
  timer = undefined;
  if (!subscribers || !isVisible()) return;
  try { await syncTracksolid(); }
  catch (error) { console.error('GPS sync failed:', error); }
  if (subscribers && isVisible() && !timer) {
    timer = setTimeout(() => { void tick(); }, coordinator.delay());
  }
}

function visibilityChanged() {
  if (timer) clearTimeout(timer);
  timer = undefined;
  if (isVisible()) void tick();
}

// Ref-counted automatic refresh: route changes and multiple maps do not add timers.
export function subscribeTracksolidSync() {
  subscribers += 1;
  if (subscribers === 1) {
    document.addEventListener('visibilitychange', visibilityChanged);
    void tick();
  }
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    subscribers -= 1;
    if (!subscribers) {
      if (timer) clearTimeout(timer);
      timer = undefined;
      document.removeEventListener('visibilitychange', visibilityChanged);
    }
  };
}
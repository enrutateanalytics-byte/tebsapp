import { describe, expect, it, vi } from 'vitest';
import { createSyncCoordinator } from '@/lib/tracksolidCoordinator';
import { preparePositions, providerTimestamp } from '../../supabase/functions/sync-tracksolid/positions';

describe('Tracksolid coordination', () => {
  it('shares a single in-flight request across simultaneous callers', async () => {
    let release: ((value: { success: boolean; synced: number }) => void) | undefined;
    const invoke = vi.fn(() => new Promise<{ success: boolean; synced: number }>((resolve) => { release = resolve; }));
    const coordinator = createSyncCoordinator(invoke);
    const first = coordinator.request();
    const second = coordinator.request();
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(first).toBe(second);
    if (!release) throw new Error('Request did not start');
    release({ success: true, synced: 2 });
    expect((await first).synced).toBe(2);
  });

  it('does not start another run during the shared 15-second cooldown', async () => {
    let now = 1000;
    const invoke = vi.fn(async () => ({ success: true, synced: 2 }));
    const coordinator = createSyncCoordinator(invoke, () => now);
    await coordinator.request();
    now += 14999;
    expect((await coordinator.request()).skipped).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(1);
    now += 1;
    await coordinator.request();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('recovers after failed requests and backs off repeated failures', async () => {
    let now = 1000;
    const invoke = vi.fn().mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ success: false, synced: 0, error: 'provider failed' })
      .mockResolvedValue({ success: true, synced: 1 });
    const coordinator = createSyncCoordinator(invoke, () => now);
    await expect(coordinator.request()).rejects.toThrow('timeout');
    expect(coordinator.delay()).toBe(15000);
    now += 15000;
    await expect(coordinator.request()).rejects.toThrow('provider failed');
    expect(coordinator.delay()).toBe(30000);
    now += 30000;
    expect((await coordinator.request()).synced).toBe(1);
    expect(coordinator.delay()).toBe(15000);
  });
});

const units = new Map([['device-1', 'unit-1'], ['device-2', 'unit-2']]);
const location = { imei: 'device-1', lat: 32.51, lng: -117.03, speed: 0, direction: 0,
  gpsTime: '2026-12-04 21:00:00', positionTime: '' };

describe('GPS batch preparation', () => {
  it('normalizes provider times to UTC instead of the server local timezone', () => {
    expect(providerTimestamp('2026-12-04 21:00:00')).toBe('2026-12-04T21:00:00.000Z');
    expect(providerTimestamp('2026-12-04T14:00:00-07:00')).toBe('2026-12-04T21:00:00.000Z');
  });

  it('keeps one newest provider reading per unit in a batch', () => {
    const positions = preparePositions([location, location,
      { ...location, gpsTime: '2026-12-04 21:00:08' },
      { ...location, gpsTime: '2026-12-04 20:59:00' },
      { ...location, imei: 'device-2' }], units);
    expect(positions).toHaveLength(2);
    expect(positions[0].provider_time).toBe('2026-12-04T21:00:08.000Z');
    expect(positions[0].speed).toBe(0);
    expect(positions[0].heading).toBe(0);
  });

  it('does not fabricate timestamps or zero coordinates for invalid readings', () => {
    expect(preparePositions([
      { ...location, gpsTime: '' }, { ...location, imei: 'unknown' },
      { ...location, lat: NaN }, { ...location, lat: 100 },
      { ...location, lat: 0, lng: 0 },
    ], units)).toEqual([]);
  });
});
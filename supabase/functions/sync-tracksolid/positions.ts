export interface ProviderLocation {
  imei: string;
  lat: number;
  lng: number;
  speed: number;
  direction: number;
  gpsTime: string;
  positionTime: string;
}

// Tracksolid's timezone-less date strings are UTC, like its request timestamps.
export function providerTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const text = value.trim().replace(' ', 'T');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.test(text)) return null;
  const time = Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(text) ? text : `${text}Z`);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

export function preparePositions(locations: ProviderLocation[], unitIds: Map<string, string>) {
  const latest = new Map<string, {
    unit_id: string; latitude: number; longitude: number;
    speed: number | null; heading: number | null; provider_time: string;
  }>();
  for (const location of locations) {
    const unitId = unitIds.get(location.imei);
    const time = providerTimestamp(location.gpsTime) ?? providerTimestamp(location.positionTime);
    if (!unitId || !time || !Number.isFinite(location.lat) || !Number.isFinite(location.lng)
      || Math.abs(location.lat) > 90 || Math.abs(location.lng) > 180
      || (location.lat === 0 && location.lng === 0)) continue;
    const previous = latest.get(unitId);
    if (previous && previous.provider_time >= time) continue;
    latest.set(unitId, {
      unit_id: unitId, latitude: location.lat, longitude: location.lng,
      speed: Number.isFinite(location.speed) ? location.speed : null,
      heading: Number.isFinite(location.direction) ? location.direction : null,
      provider_time: time,
    });
  }
  return [...latest.values()];
}
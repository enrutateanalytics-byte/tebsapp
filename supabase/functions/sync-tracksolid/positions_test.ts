import { strict as assert } from 'node:assert';
import { preparePositions, providerTimestamp } from './positions.ts';

Deno.test('deduplicates a batch by unit and latest provider timestamp', () => {
  const reading = { imei: 'test', lat: 32.5, lng: -117, speed: 0, direction: 0,
    gpsTime: '2026-12-04 21:00:00', positionTime: '' };
  const rows = preparePositions([reading, reading,
    { ...reading, gpsTime: '2026-12-04 21:00:08' }], new Map([['test', 'unit']]));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].provider_time, '2026-12-04T21:00:08.000Z');
  assert.equal(rows[0].speed, 0);
});

Deno.test('rejects invalid timestamps and coordinates without fabricating fresh readings', () => {
  assert.equal(providerTimestamp('invalid'), null);
  assert.equal(providerTimestamp('2026-12-04 21:00:00'), '2026-12-04T21:00:00.000Z');
  const rows = preparePositions([{ imei: 'test', lat: NaN, lng: -117, speed: 0,
    direction: 0, gpsTime: '2026-12-04 21:00:00', positionTime: '' }], new Map([['test', 'unit']]));
  assert.equal(rows.length, 0);
});
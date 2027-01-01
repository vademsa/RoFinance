import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GoogleSheets } from '../../server/googleSheets';
import { Lanes, Pace, Slots } from '../../server/pace';
import { fakeGoogle } from './fakeGoogle';

const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('work in one lane never overlaps, other lanes do not wait, and a failure stops nobody', async () => {
  const lanes = new Lanes(), log: string[] = [];
  const job = (name: string, ms: number, fail = false) => async () => { log.push(`+${name}`); await later(ms); log.push(`-${name}`); if (fail) throw new Error(name); return name; };
  const results = await Promise.allSettled([lanes.run('x', job('a', 30, true)), lanes.run('x', job('b', 5)), lanes.run('y', job('c', 1))]);
  assert.deepEqual(results.map((item) => item.status), ['rejected', 'fulfilled', 'fulfilled']);
  assert.deepEqual(log.filter((item) => !item.includes('c')), ['+a', '-a', '+b', '-b']); assert.ok(log.indexOf('-c') < log.indexOf('-a'));
});

test('slots limit how much runs at once', async () => {
  const slots = new Slots(3); let now = 0, most = 0;
  await Promise.allSettled(Array.from({ length: 20 }, (_, i) => slots.run(async () => { most = Math.max(most, ++now); await later(2); now--; if (i % 4 === 0) throw new Error('x'); })));
  assert.equal(most, 3); assert.equal(now, 0);
});

test('calls are spread over the window, and a turn too far away is refused', async () => {
  const pace = new Pace(5, 100), started = performance.now(), at: number[] = [];
  await Promise.all(Array.from({ length: 12 }, () => pace.turn(1000).then((ok) => { assert.ok(ok); at.push(performance.now() - started); })));
  assert.ok(at[4] < 50 && at[5] >= 95 && at[10] >= 195, at.join());
  const full = new Pace(1, 10_000); assert.equal(await full.turn(0), true); assert.equal(await full.turn(50), false);
});

test('when Google is busy the same call is made again after a short wait', async () => {
  const google = fakeGoogle(), sheets = new GoogleSheets(async () => ({ clientId: 'c', clientSecret: 's' }), google.http);
  const id = await sheets.create('refresh'); google.state.busy = 1;
  await sheets.write('refresh', id, { jars: [] }, '2');
  assert.equal((await sheets.read('refresh', id)).revision, '2');
});

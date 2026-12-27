import assert from 'node:assert/strict';
import test from 'node:test';
import { NavigationHistory, viewFromHash, hashFromView, type HistoryPort } from '../../src/lib/navigationHistory';

function fixture(hash = '#/overview') {
  const entries: { state: unknown; hash: string }[] = [{ state: null, hash }];
  let cursor = 0, callback = (_state: unknown) => {}, scroll: [number, number] = [0, 0];
  const port: HistoryPort = {
    state: () => entries[cursor].state, hash: () => entries[cursor].hash,
    push: (state, hash) => { entries.splice(cursor + 1); entries.push({ state, hash }); cursor++; },
    replace: (state, hash) => { entries[cursor] = { state, hash }; },
    go: delta => { const next = cursor + delta; if (next < 0 || next >= entries.length) return; cursor = next; queueMicrotask(() => callback(entries[cursor].state)); },
    listen: fn => { callback = fn; return () => { callback = () => {}; }; },
    scroll: () => scroll, restore: value => { scroll = value; },
  };
  const history = new NavigationHistory(port);
  history.register('navigation.tab', 'jars', { kind: 'page' });
  history.register('navigation.jars', false, { kind: 'page' });
  history.register('overlay.form', false, { kind: 'overlay' });
  history.register('draft', null, { kind: 'context' });
  history.start();
  return { history, entries, port, setScroll: (value: [number, number]) => { scroll = value; }, scroll: () => scroll };
}
const tick = async () => { await Promise.resolve(); await Promise.resolve(); };

test('history supports public deep links and whitelists untrusted hashes', () => {
  assert.equal(viewFromHash('#/jars')['navigation.jars'], true);
  assert.equal(viewFromHash('#/lending')['navigation.section'], 'loans');
  assert.equal(viewFromHash('#/unknown?amount=123')['navigation.tab'], 'jars');
  assert.equal(viewFromHash('#/constructor')['navigation.tab'], 'jars');
  assert.equal(viewFromHash('#/__proto__')['navigation.tab'], 'jars');
  assert.equal(hashFromView({ 'navigation.tab': 'analytics', amount: 123 }), '#/analytics');
});
test('page navigation batches setters, restores scroll and supports Back and Forward', async () => {
  const f = fixture(); f.setScroll([0, 300]);
  f.history.set('navigation.jars', true); f.history.set('draft', 'private'); await tick();
  assert.equal(f.entries.length, 2); assert.equal(f.port.hash(), '#/jars');
  f.setScroll([0, 0]); f.port.go(-1); await tick();
  assert.equal(f.history.get('navigation.jars'), false); assert.deepEqual(f.scroll(), [0, 300]);
  f.port.go(1); await tick(); assert.equal(f.history.get('navigation.jars'), true);
  assert.ok(!JSON.stringify(f.entries).includes('private'));
});
test('closing a popup consumes its entry instead of adding a phantom Back step; Forward reopens', async () => {
  const f = fixture(); f.history.set('navigation.jars', true); await tick();
  f.history.set('overlay.form', true); await tick();
  f.history.set('draft', { amount: 1234567 }); await tick();
  assert.equal(f.entries.length, 3);
  f.history.set('overlay.form', false); await tick();
  assert.equal(f.history.get('navigation.jars'), true); assert.equal(f.port.hash(), '#/jars');
  assert.equal(f.entries.length, 3);
  f.port.go(1); await tick(); assert.equal(f.history.get('overlay.form'), true);
  assert.deepEqual(f.history.get('draft'), { amount: 1234567 });
  f.port.go(-1); await tick(); f.port.go(-1); await tick();
  assert.equal(f.history.get('navigation.jars'), false);
  assert.ok(!JSON.stringify(f.entries).includes('1234567'));
});
test('nested popups close only the top layer and page navigation clears overlays', async () => {
  const f = fixture();
  f.history.register('overlay.child', null, { kind: 'overlay' });
  f.history.set('overlay.form', true); await tick();
  f.history.set('overlay.child', { id: 'child', draft: 'not-in-browser-state' }); await tick();
  f.port.go(-1); await tick(); assert.equal(f.history.get('overlay.form'), true); assert.equal(f.history.get('overlay.child'), null);
  f.port.go(1); await tick(); assert.equal((f.history.get('overlay.child') as { id: string }).id, 'child');
  f.history.set('navigation.tab', 'analytics'); await tick();
  assert.equal(f.history.get('overlay.form'), false); assert.equal(f.history.get('overlay.child'), null);
});
test('lazy registration does not add entries; typing replaces only the in-memory snapshot', async () => {
  const f = fixture();
  f.history.register('overlay.editor', null, { kind: 'overlay' });
  f.history.set('overlay.editor', { id: 'item-one', text: '' }); await tick();
  f.history.set('overlay.editor', { id: 'item-one', text: 'edited' }); await tick();
  assert.equal(f.entries.length, 2);
  f.history.register('lazy-page', 'default', { kind: 'page' });
  f.history.set('draft', 'context'); await tick(); assert.equal(f.entries.length, 2);
});
test('account changes invalidate old popup/draft snapshots, including Forward into previous account history', async () => {
  const f = fixture(); f.history.setOwner('one');
  f.history.set('overlay.form', true); f.history.set('draft', 'old-account'); await tick();
  f.port.go(-1); await tick();
  f.history.setOwner('two'); f.port.go(1); await tick();
  assert.equal(f.history.get('overlay.form'), false); assert.equal(f.history.get('draft'), null);
});

test('scroll is captured before subscribers reset layout during a page change', async () => {
  const f = fixture(); f.setScroll([0, 900]);
  f.history.subscribe(() => f.setScroll([0, 0]));
  f.history.set('navigation.tab', 'transactions'); await tick();
  f.port.go(-1); await tick(); assert.deepEqual(f.scroll(), [0, 900]);
});

test('a rapid next click survives an asynchronous close/popstate and closing parents clears children', async () => {
  const f = fixture();
  f.history.register('overlay.form.child', false, { kind: 'overlay' });
  f.history.set('overlay.form', true); await tick();
  f.history.set('overlay.form.child', true); await tick();
  f.history.set('overlay.form', false);
  await Promise.resolve(); // commit has called go(), but popstate is still queued
  f.history.set('navigation.tab', 'analytics');
  await tick(); await tick();
  assert.equal(f.history.get('navigation.tab'), 'analytics');
  assert.equal(f.history.get('overlay.form'), false);
  assert.equal(f.history.get('overlay.form.child'), false);
  assert.equal(f.port.hash(), '#/analytics');
});

test('a deferred new page preserves the target scroll before the DOM has restored it', async () => {
  const f = fixture(); f.setScroll([0, 700]);
  f.history.set('overlay.form', true); await tick();
  const restored: [number, number][] = [];
  f.port.restore = value => { restored.push(value); }; // browser restoration awaits rAF
  f.setScroll([0, 0]);
  f.history.set('overlay.form', false); await Promise.resolve();
  f.history.set('navigation.tab', 'analytics'); await tick(); await tick();
  f.port.go(-1); await tick();
  assert.deepEqual(restored[restored.length - 1], [0, 700]);
});

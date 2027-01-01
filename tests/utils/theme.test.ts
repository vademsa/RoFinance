import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { applyLook, lookOf, rememberedTheme, rememberLook } from '../../src/lib/theme';

test('each theme resolves to a base and its palette', () => {
  assert.deepEqual(lookOf('dark', true), { base: 'dark' });
  assert.deepEqual(lookOf('light', false), { base: 'light' });
  assert.deepEqual(lookOf('mono', false), { base: 'dark', palette: 'mono' });
  assert.deepEqual(lookOf('gold', true), { base: 'dark', palette: 'gold' });
  assert.deepEqual(lookOf('system', true), { base: 'light' });
  assert.deepEqual(lookOf('system', false), { base: 'dark' });
  assert.deepEqual(lookOf('from-a-newer-version' as never, true), { base: 'dark' });
});
test('leaving a palette removes it', () => {
  const root = { dataset: {} as Record<string, string> } as unknown as HTMLElement;
  applyLook(root, lookOf('gold', false)); assert.deepEqual({ ...root.dataset }, { theme: 'dark', palette: 'gold' });
  applyLook(root, lookOf('light', false)); assert.deepEqual({ ...root.dataset }, { theme: 'light' });
});
test('the last look is remembered by name only, and a broken memory falls back', () => {
  let kept: string | null = null;
  const shelf = { getItem: () => kept, setItem: (_: string, value: string) => { kept = value; } };
  assert.equal(rememberedTheme('dark', shelf), 'dark');
  for (const theme of ['mono', 'gold', 'light', 'dark', 'system'] as const) { rememberLook(theme, lookOf(theme, true), shelf); assert.equal(rememberedTheme('dark', shelf), theme); }
  rememberLook('gold', lookOf('gold', true), shelf); assert.equal(kept, 'gold dark gold');
  rememberLook('light', lookOf('light', true), shelf); assert.equal(kept, 'light light');
  kept = 'toString x'; assert.equal(rememberedTheme('dark', shelf), 'dark');
  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  rememberLook('gold', lookOf('gold', true), blocked); assert.equal(rememberedTheme('dark', blocked), 'dark');
});
test('both looks fill in every shared surface, and black and white keeps its greys neutral', () => {
  const light = readFileSync('src/index.css', 'utf8'), themes = readFileSync('src/themes.css', 'utf8');
  const defined = new Set([...light.matchAll(/(--l-[\w-]+):/g)].map(m => m[1]));
  for (const [, name] of light.matchAll(/var\((--l-[\w-]+)/g)) assert.ok(defined.has(name), name);
  const block = (look: string) => new RegExp(`html\\[data-palette='${look}'\\] \\{([^}]*)\\}`).exec(themes)![1];
  const used = new Set([...themes.matchAll(/var\((--p-[\w-]+)/g)].map(m => m[1]));
  assert.ok(used.size > 8);
  for (const look of ['mono', 'gold']) for (const name of used) assert.ok(block(look).includes(`${name}:`), `${look} lacks ${name}`);
  for (const [, name, hex] of block('mono').matchAll(/(--[\w-]+): #(\w{6})/g)) {
    if (/emerald|rose|income|expense/.test(name)) continue;
    const channels = hex.match(/../g)!.map(part => parseInt(part, 16));
    assert.ok(Math.max(...channels) - Math.min(...channels) <= 3, `${name} is not grey`);
  }
});

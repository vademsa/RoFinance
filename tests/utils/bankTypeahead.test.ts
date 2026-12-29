import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceBankTypeahead, type BankTypeaheadState } from '../../src/utils/bankTypeahead';

const empty: BankTypeaheadState = { query: '', typedAt: 0 };

function type(text: string, code = '') {
  let state = empty;
  let time = 2000;
  for (const key of text) {
    const next = advanceBankTypeahead(state, key, code, time += 50);
    state = next.state;
    code = next.code ?? code;
  }
  return { state, code };
}

test('hidden bank search matches name prefixes, bank codes and wallet aliases', () => {
  for (const [query, code] of [['tech', 'TCB'], ['VCB', 'VCB'], ['cake', 'CAKE'], ['viettelpay', 'VIETTELMONEY'], ['vímo', 'MOMO']]) {
    assert.equal(type(query).code, code, query);
  }
});

test('repeated initials cycle through matching banks and wrap', () => {
  const first = advanceBankTypeahead(empty, 's', '', 2000);
  assert.equal(first.code, 'SEAB');
  const second = advanceBankTypeahead(first.state, 's', first.code!, 2100);
  assert.equal(second.code, 'STB');
  const third = advanceBankTypeahead(second.state, 's', second.code!, 2200);
  assert.equal(third.code, 'SHB');
  const fourth = advanceBankTypeahead(third.state, 's', third.code!, 2300);
  assert.equal(fourth.code, 'SHOPEEPAY');
  assert.equal(advanceBankTypeahead(fourth.state, 's', fourth.code!, 2400).code, 'SEAB');
  assert.equal(advanceBankTypeahead(first.state, 's', first.code!, 9000).code, 'STB');
});

test('a pause starts a new search and unmatched prefixes do not select arbitrary values', () => {
  const previous = type('tech');
  assert.equal(advanceBankTypeahead(previous.state, 'u', previous.code, 5000).code, 'UOB');
  assert.equal(type('zzzz').code, 'ZALOPAY'); // Repeated initial still cycles its only match.
  assert.equal(advanceBankTypeahead(empty, 'x', 'TCB', 2000).code, undefined);
  assert.equal(type('vxx', 'TCB').state.query, 'vxx');
  assert.equal(type('vxx', 'TCB').code, type('v').code);
});

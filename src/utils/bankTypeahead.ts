import { BANK_OPTIONS } from '../../shared/banks';

export interface BankTypeaheadState {
  query: string;
  typedAt: number;
}

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/đ/gi, 'd').replace(/[^a-z0-9]/gi, '').toLowerCase();

/** Resolve only allowlisted banks; typing never creates a free-form value. */
export function advanceBankTypeahead(state: BankTypeaheadState, key: string, currentCode: string, now: number) {
  const character = normalize(key);
  const previous = now - state.typedAt < 1000 ? state.query : '';
  const cycle = previous === character;
  const query = cycle ? character : previous + character;
  const matches = BANK_OPTIONS.filter(bank => [bank.code, bank.shortName, bank.name,
    ...('aliases' in bank ? bank.aliases : []),
  ].some(label => normalize(label).startsWith(query)));
  const currentIndex = matches.findIndex(bank => bank.code === currentCode);
  const match = matches.length === 0 ? undefined : cycle ? matches[(currentIndex + 1) % matches.length] : matches[0];
  return { state: { query, typedAt: now }, code: match?.code };
}

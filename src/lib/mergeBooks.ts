import type { LocalAppData } from './localDb';

type Books = Partial<LocalAppData>;
type Row = { id: string } & Record<string, unknown>;
const LISTS = ['jars', 'archivedJars', 'transactions', 'customCategories', 'bankAccounts', 'cryptoAssets', 'safetyInvestments', 'debtItems', 'loans'] as const;
const KEYS = [...LISTS, 'monthlyIncome', 'activeJarPlanId', 'jarPlanSnapshots', 'isAmountsHidden', 'preferences', 'activeCycleStart', 'monthlySummaries'] as const;
/** Worked out from the entries every time the books open, so a difference here is not a choice anybody made. */
const DERIVED: Record<string, string[]> = { jars: ['currentSpent'], bankAccounts: ['balance', 'lastSynced'], debtItems: ['remainingAmount', 'status'] };

/** The database returns the same object with its keys in another order. */
export const canonical = (value: unknown) => JSON.stringify(value ?? null, (_key, part) => part && typeof part === 'object' && !Array.isArray(part)
  ? Object.fromEntries(Object.entries(part).filter(([, item]) => item !== undefined).sort(([a], [b]) => a < b ? -1 : 1)) : part);
export const sameBooks = (mine: Books, theirs: Books) => KEYS.every((key) => mine[key] === undefined || canonical(mine[key]) === canonical(theirs[key]));
export async function fingerprint(books: Books) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(KEYS.map((key) => books[key] ?? null))));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const without = (row: Row, fields: string[]) => canonical(Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key))));

/**
 * Puts entries written offline onto books that another device changed meanwhile.
 * Null whenever both sides touched the same thing: a person has to decide that, not this function.
 */
export function mergeBooks(base: Books, mine: Books, theirs: Books): Books | null {
  // Closing a cycle rewrites limits and summaries from every entry; two versions of that cannot be combined.
  if (mine.activeCycleStart !== theirs.activeCycleStart || base.activeCycleStart !== mine.activeCycleStart) return null;
  const merged: Record<string, unknown> = { ...theirs };
  for (const key of KEYS) {
    if (mine[key] === undefined || canonical(mine[key]) === canonical(base[key]) || canonical(mine[key]) === canonical(theirs[key])) continue;
    const isList = (LISTS as readonly string[]).includes(key);
    if (!isList) {
      if (canonical(theirs[key]) !== canonical(base[key])) return null;
      merged[key] = mine[key];
      continue;
    }
    const lists = [base[key] || [], mine[key], theirs[key] || []] as unknown as Row[][];
    const [before, ours, others] = lists.map((list) => new Map(list.map((row) => [row.id, row])));
    // An entry may point at a jar, account or debt that the other side removed.
    if (key !== 'transactions' && [...before.keys()].some((id) => !ours.has(id) || !others.has(id))) return null;
    const derived = DERIVED[key] || [], changed = (row: Row | undefined, from: Row | undefined) => row && from ? without(row, derived) !== without(from, derived) : row !== from;
    const ourChanges = [...new Set([...before.keys(), ...ours.keys()])].filter((id) => changed(ours.get(id), before.get(id)));
    const otherChanges = new Set([...new Set([...before.keys(), ...others.keys()])].filter((id) => changed(others.get(id), before.get(id))));
    // Jar percentages add up to 100 only as a set.
    if (key === 'jars' && ourChanges.length && otherChanges.size) return null;
    if (ourChanges.some((id) => otherChanges.has(id))) return null;
    const ourIds = new Set(ourChanges), added = lists[1].filter((row) => ourIds.has(row.id) && !before.has(row.id));
    const kept = lists[2].flatMap((row) => !ourIds.has(row.id) ? [row] : ours.has(row.id) ? [ours.get(row.id)!] : []);
    merged[key] = lists[1][0] && added.includes(lists[1][0]) ? [...added, ...kept] : [...kept, ...added];
  }
  // The same bank alert recorded on both devices is one payment, not two.
  const alerts = ((merged.transactions || []) as { bankTransactionId?: string }[]).map((row) => row.bankTransactionId).filter(Boolean);
  const known = ((theirs.transactions || []) as { bankTransactionId?: string }[]).map((row) => row.bankTransactionId).filter(Boolean);
  if (alerts.length - new Set(alerts).size > known.length - new Set(known).size) return null;
  // Containers removed elsewhere while only entries changed here.
  for (const key of LISTS) if (key !== 'transactions') {
    const ids = new Set(((merged[key] || []) as Row[]).map((row) => row.id));
    if (((base[key] || []) as unknown as Row[]).some((row) => !ids.has(row.id)) && canonical(mine.transactions) !== canonical(base.transactions)) return null;
  }
  return merged as Books;
}

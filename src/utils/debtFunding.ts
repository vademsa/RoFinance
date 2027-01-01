import type { DebtItem, Jar } from '../types';
import { DEFAULT_JARS } from '../constants/defaultData';
import { getEffectiveMonthlyDebtPayment } from './debtCalculator';
import { allocateWholeUnits } from './jarPlans';
import { setJarCycleAllocation } from './monthlyCycle';

/** Which jars give way to debt payments first. Codes not listed give way together with PLAY. */
const CUT_ORDER: string[][] = [['FFA', 'GIVE'], ['PLAY'], ['SAFE', 'EDU'], ['NEC']];
const tierOf = (code: string) => { const tier = CUT_ORDER.findIndex((codes) => codes.includes(code)); return tier < 0 ? 1 : tier; };
const units = (percentage: number) => Math.round(Math.max(0, percentage || 0) * 100);
/** Smaller gaps come from rounding percentages. */
const GAP_TOLERANCE = 1_000;

/** Money the debt jar needs this month for debts paid by instalments. */
export function getMonthlyDebtNeed(debts: DebtItem[], now = new Date()) {
  return debts.filter((debt) => debt.status === 'active' && debt.remainingAmount > 0)
    .reduce((total, debt) => total + Math.min(debt.remainingAmount, getEffectiveMonthlyDebtPayment(debt, now)), 0);
}

/** The debt jar to use when the current plan has none. */
export function createDebtJar(archivedJars: Jar[], occupiedIds: Set<string>): Jar {
  const saved = [...archivedJars].reverse().find((jar) => jar.code === 'DEBT') || DEFAULT_JARS.find((jar) => jar.code === 'DEBT')!;
  let id = 'jar-debt', suffix = 1;
  while (occupiedIds.has(id)) id = `jar-debt-${++suffix}`;
  return { ...saved, id, percentage: 0, targetBudget: 0, currentSpent: 0, cycleAllocation: 0, carryovers: [], transferredIn: [], lastRolloverCycleStart: undefined, debtCut: undefined };
}

export type DebtFunding = { jars: Jar[]; cutsEssentials: boolean; error?: undefined } | { jars?: undefined; cutsEssentials?: undefined; error: 'income' | 'shortfall' | 'jar' };

/**
 * Reserves the debt payments first and lets the other jars share what is left.
 * Jars give way in CUT_ORDER and get their share back in the opposite order.
 */
export function fundDebtsFirst(jars: Jar[], debts: DebtItem[], income: number, now = new Date()): DebtFunding {
  if (!Number.isFinite(income) || income <= 0) return { error: 'income' };
  const debtJar = jars.find((jar) => jar.code === 'DEBT');
  if (!debtJar) return { error: 'jar' };
  // What this cycle already paid stays covered, so a finished debt does not turn into an overspent jar.
  const need = Math.max(getMonthlyDebtNeed(debts, now), Math.min(debtJar.currentSpent || 0, debtJar.cycleAllocation || 0));
  const debtUnits = Math.max(0, Math.ceil(need / income * 10_000 - 1e-8));
  const others = jars.filter((jar) => jar.code !== 'DEBT');
  if (debtUnits > 10_000 || (debtUnits < 10_000 && !others.length)) return { error: 'shortfall' };
  const share = new Map(others.map((jar) => [jar.id, units(jar.percentage)]));
  const cut = new Map(others.map((jar) => [jar.id, units(jar.debtCut || 0)]));
  const move = (group: Jar[], amount: number, weight: (jar: Jar) => number, sign: 1 | -1) => {
    allocateWholeUnits(amount, group.map(weight)).forEach((value, index) => {
      const { id } = group[index];
      share.set(id, share.get(id)! + sign * value);
      cut.set(id, Math.max(0, cut.get(id)! - sign * value));
    });
  };
  let excess = others.reduce((total, jar) => total + share.get(jar.id)!, 0) + debtUnits - 10_000;
  const tiers = CUT_ORDER.map((_, tier) => others.filter((jar) => tierOf(jar.code) === tier));
  for (const group of tiers) {
    const taken = Math.min(excess, group.reduce((total, jar) => total + share.get(jar.id)!, 0));
    if (taken <= 0) continue;
    move(group, taken, (jar) => share.get(jar.id)!, -1);
    excess -= taken;
  }
  let freed = Math.max(0, -excess);
  for (const group of [...tiers].reverse()) {
    const returned = Math.min(freed, group.reduce((total, jar) => total + cut.get(jar.id)!, 0));
    if (returned <= 0) continue;
    move(group, returned, (jar) => cut.get(jar.id)!, 1);
    freed -= returned;
  }
  if (freed > 0) move(others, freed, (jar) => share.get(jar.id)!, 1);
  const next = jars.map((jar) => {
    const nextUnits = jar.code === 'DEBT' ? debtUnits : share.get(jar.id)!;
    const debtCut = jar.code === 'DEBT' ? undefined : (cut.get(jar.id)! / 100 || undefined);
    // Jars that keep their rate keep their amount, including income recorded straight into them.
    return nextUnits === units(jar.percentage) && (jar.cycleAllocation || 0) > 0 ? { ...jar, debtCut }
      : { ...setJarCycleAllocation(jar, income * nextUnits / 10_000), percentage: nextUnits / 100, debtCut };
  });
  const essentials = jars.find((jar) => jar.code === 'NEC');
  return { jars: next, cutsEssentials: Boolean(essentials && share.get(essentials.id)! < units(essentials.percentage)) };
}

/** Above zero the debt jar is short of this month's payments; below zero it holds more than needed. */
export function getDebtJarGap(jars: Jar[], debts: DebtItem[], now = new Date()) {
  const debtJar = jars.find((jar) => jar.code === 'DEBT');
  const need = getMonthlyDebtNeed(debts, now), held = debtJar?.cycleAllocation || 0;
  if (need - held > GAP_TOLERANCE) return need - held;
  const surplus = held - Math.max(need, debtJar?.currentSpent || 0);
  // A rate is kept to two decimals, so a little above the payment is normal.
  return surplus > Math.max(GAP_TOLERANCE, held * 0.02) ? -surplus : 0;
}

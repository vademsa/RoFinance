import { useEffect, useMemo, useRef, useState } from 'react';
import { phoneNotices } from '@platform';
import type { DebtItem, Transaction } from '../types';
import { billsToRemind, debtNotices, unpaidBills, type DebtNotice } from '../utils/debtReminders';
import { toLocalDateKey } from '../utils/monthlyCycle';

/** Reminds about every debt from its own dates. `debts` is undefined until the books are open. */
export function useDebtReminders(signedOut: boolean, debts: DebtItem[] | undefined, transactions: Transaction[], english: boolean, onPaid: (debtIds: string[]) => void) {
  const [today, setToday] = useState(() => toLocalDateKey(new Date()));
  const [wakes, setWakes] = useState(0);
  const [tapped, setTapped] = useState<DebtNotice['bills'] | null>(null);
  const paid = useRef(onPaid); paid.current = onPaid;
  const bills = useMemo(() => debts ? unpaidBills(debts, transactions) : undefined, [debts, transactions]);
  useEffect(() => {
    const wake = () => { if (document.visibilityState === 'visible') { setToday(toLocalDateKey(new Date())); setWakes((value) => value + 1); } };
    const timer = window.setInterval(() => setToday(toLocalDateKey(new Date())), 60_000);
    document.addEventListener('visibilitychange', wake);
    const stop = phoneNotices?.onPaid(setTapped);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', wake); stop?.(); };
  }, []);
  // "Paid" on a notification may open the app: wait for the books, and skip what was paid meanwhile.
  useEffect(() => {
    if (!tapped || !bills) return;
    setTapped(null);
    const open = tapped.filter((item) => bills.some((bill) => bill.debt.id === item.debtId && bill.due === item.due));
    if (open.length) paid.current(open.map((item) => item.debtId));
  }, [tapped, bills]);
  const key = signedOut ? '[]' : bills && JSON.stringify(bills);
  useEffect(() => {
    if (key === undefined) return;
    void phoneNotices?.replace(debtNotices(JSON.parse(key), new Date(), english), english).catch(() => undefined);
  }, [key, english, today, wakes]);
  return { today, due: useMemo(() => billsToRemind(bills || [], today), [bills, today]) };
}

import type { DebtNotice } from '../utils/debtReminders';

/** Notifications that the phone shows by itself; a browser has none. */
export interface PhoneNotices {
  /** Shows the phone's own permission question. */
  ask(): Promise<boolean>;
  /** False once the owner has refused. */
  allowed(): Promise<boolean>;
  /** Makes what is scheduled equal to these. Asks for permission the first time there is something to show. */
  replace(notices: DebtNotice[], english: boolean): Promise<void>;
  /** The owner tapped "Paid" on a notification, perhaps while the app was closed. */
  onPaid(listener: (bills: DebtNotice['bills']) => void): () => void;
}

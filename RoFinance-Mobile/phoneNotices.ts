import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import type { PhoneNotices } from '../src/lib/phoneNotices';
import type { DebtNotice } from '../src/utils/debtReminders';

const CHANNEL = 'debt-payments', ACTIONS = 'DEBT_PAYMENT', PAID = 'paid', ASKED = 'rofinance-notices-asked';
/** Numbers stay below 2^31; the hour tells the notifications of one bill apart. */
const HOURS = 2_000;
let queue: Promise<unknown> = Promise.resolve();

// Scheduled on the phone itself, so reminders need neither a network nor an open app.
export const phoneNotices: PhoneNotices = {
  ask: async () => (await LocalNotifications.requestPermissions()).display === 'granted',
  allowed: async () => (await LocalNotifications.checkPermissions()).display === 'granted',
  replace(notices, english) {
    const work = queue.then(async () => {
      // The same bills and time always has the same number: what stays valid is never cancelled, and nothing is shown twice.
      const numbered = notices.map((notice) => ({ ...notice, id: billOf(notice.bills) * HOURS + Math.floor(notice.at.getTime() / 3_600_000) % HOURS })), wanted = new Set(numbered.map(({ id }) => id));
      const stale = (await LocalNotifications.getPending()).notifications.filter(({ id }) => !wanted.has(id));
      if (stale.length) await LocalNotifications.cancel({ notifications: stale.map(({ id }) => ({ id })) });
      // One already on the screen stays only while all its bills are unpaid.
      const open = new Set(notices.map(({ bills }) => billOf(bills)));
      const { notifications: shown } = await LocalNotifications.getDeliveredNotifications();
      const done = shown.filter(({ id }) => !open.has(Math.floor(id / HOURS)));
      if (!notices.length && shown.length) await LocalNotifications.removeAllDeliveredNotifications();
      else if (done.length) await LocalNotifications.removeDeliveredNotificationsById({ ids: done.map(({ id }) => id) });
      if (!notices.length) return;
      if ((await LocalNotifications.checkPermissions()).display !== 'granted') {
        if ((await Preferences.get({ key: ASKED })).value) return;
        await Preferences.set({ key: ASKED, value: '1' });
        if ((await LocalNotifications.requestPermissions()).display !== 'granted') return;
      }
      if (Capacitor.getPlatform() === 'android') await LocalNotifications.createChannel({ id: CHANNEL, name: english ? 'Debt payments' : 'Nhắc trả nợ', importance: 4, visibility: 0 });
      await LocalNotifications.registerActionTypes({ types: [{ id: ACTIONS, actions: [{ id: PAID, title: english ? 'Paid' : 'Đã thanh toán', foreground: true }] }] });
      await LocalNotifications.schedule({ notifications: numbered.map(({ id, at, bills, title, body }) => ({
        id, title, body, schedule: { at, allowWhileIdle: true }, channelId: CHANNEL, actionTypeId: ACTIONS,
        largeBody: body, threadIdentifier: CHANNEL, extra: { bills: JSON.stringify(bills) }, isExactNotification: false,
      })) });
    });
    queue = work.catch(() => undefined);
    return work;
  },
  onPaid(listener) {
    const handle = LocalNotifications.addListener('localNotificationActionPerformed', ({ actionId, notification }) => {
      if (actionId !== PAID) return;
      try {
        const bills: unknown = JSON.parse(String((notification.extra as { bills?: unknown } | undefined)?.bills));
        if (Array.isArray(bills)) listener(bills.filter((bill): bill is DebtNotice['bills'][number] => typeof bill?.debtId === 'string' && typeof bill.due === 'string'));
      } catch { /* Written by another version of the app. */ }
    });
    return () => { void handle.then((value) => value.remove()); };
  },
};

/** Android reports only the number of a notification on the screen, so the number itself tells which bills it covers. */
function billOf(bills: DebtNotice['bills']) {
  let hash = 0;
  for (const char of bills.map(({ debtId, due }) => `${debtId}|${due}`).join()) hash = Math.imul(hash, 31) + char.charCodeAt(0) | 0;
  return (hash >>> 0) % 1_000_000;
}

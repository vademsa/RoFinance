import { KeychainAccess, SecureStorage } from '@aparajita/capacitor-secure-storage';
import { Preferences } from '@capacitor/preferences';
import type { OfflineBooks } from '../src/lib/accountBooks';
import { createDeviceCopy, type SealedCopy, type Shelf } from '../src/lib/deviceCopy';
import type { AuthUser } from './mobileApi';

// The key lives in the Android Keystore / iOS Keychain. Only AES-GCM output is written to the app's ordinary storage.
const KEY = 'rofinance-offline-key:', OWNER = 'rofinance-offline-owner', BOOKS = 'rofinance-offline:';
const userKey = (owner: string) => `${owner}:user`;

const toText = (bytes: Uint8Array) => {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
};
const toBytes = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const secret = (key: string, value: string) => SecureStorage.set(key, value, false, false, KeychainAccess.whenUnlockedThisDeviceOnly);

const shelf: Shelf = {
  async get(key): Promise<SealedCopy | undefined> {
    const { value } = await Preferences.get({ key: BOOKS + key });
    if (!value) return undefined;
    const [iv, body] = value.split('.');
    try { return { iv: toBytes(iv), body: toBytes(body).buffer }; } catch { return undefined; }
  },
  put: (key, copy) => Preferences.set({ key: BOOKS + key, value: `${toText(copy.iv)}.${toText(new Uint8Array(copy.body))}` }),
  remove: (key) => Preferences.remove({ key: BOOKS + key }),
};
async function keyOf(owner: string) {
  const known = await SecureStorage.get(KEY + owner, false, false);
  if (typeof known === 'string' && known) return known;
  // iOS answers "no key" while the phone is locked; replacing it then would lose what was sealed.
  if (document.visibilityState === 'hidden') throw new Error('Điện thoại đang khóa.');
  const created = toText(crypto.getRandomValues(new Uint8Array(32)));
  await secret(KEY + owner, created);
  return created;
}
const copies = createDeviceCopy(shelf, keyOf);

export const offlineBooks: OfflineBooks = {
  ...copies,
  offline: true,
  async remember(user) {
    await copies.put(userKey(user.id), user);
    await secret(OWNER, user.id);
  },
  async remembered() {
    const owner = await SecureStorage.get(OWNER, false, false);
    return typeof owner === 'string' && owner ? copies.get<AuthUser>(userKey(owner)) : undefined;
  },
  async close(owner, keepKey) {
    if (await SecureStorage.get(OWNER, false, false) === owner) await SecureStorage.remove(OWNER, false);
    await copies.remove(userKey(owner));
    copies.forgetKey(owner);
    // Without its key, anything left on the phone can never be opened again.
    if (!keepKey) await SecureStorage.remove(KEY + owner, false);
  },
};

/** iOS Keychain items may survive uninstalling the app. */
export async function eraseOfflineKeys() {
  for (const key of await SecureStorage.keys(false)) if (key === OWNER || key.startsWith(KEY)) await SecureStorage.remove(key, false);
}

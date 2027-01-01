import { Capacitor } from '@capacitor/core';
import { Media } from '@capacitor-community/media';
import type { PhonePayments } from '../src/lib/phonePayments';

const ALBUM = 'RoFinance';

export const phonePayments: PhonePayments = {
  async savePicture(image) {
    if (Capacitor.getPlatform() !== 'android') { await Media.savePhoto({ path: image }); return; } // iPhone: the library itself, which needs permission to add only.
    await Media.createAlbum({ name: ALBUM }).catch(() => undefined); // Refused when it already exists.
    await Media.savePhoto({ path: image, albumIdentifier: `${(await Media.getAlbumsPath()).path}/${ALBUM}`, fileName: `QR_${Date.now()}` });
  },
  openApp(url) {
    return new Promise((resolve) => {
      const finish = (opened: boolean) => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', seen); resolve(opened); };
      const seen = () => { if (document.visibilityState === 'hidden') finish(true); };
      const timer = window.setTimeout(() => finish(false), 3000);
      document.addEventListener('visibilitychange', seen);
      // The phone's shell hands addresses it does not know to the system.
      const link = document.createElement('a'); link.href = url; link.click();
    });
  },
};

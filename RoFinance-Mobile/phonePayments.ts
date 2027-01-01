import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Media } from '@capacitor-community/media';
import type { PhonePayments } from '../src/lib/phonePayments';

const ALBUM = 'RoFinance', SHARED = { path: 'vietqr.png', directory: Directory.Cache };

export const phonePayments: PhonePayments = {
  async sharePicture(image, title) {
    const data = image.slice(image.indexOf(',') + 1);
    // The iPhone's web view has the system's share sheet built in; it only opens straight after a tap, so nothing may be awaited before it.
    const files = [new File([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))], SHARED.path, { type: 'image/png' })];
    if (navigator.canShare?.({ files })) {
      try { await navigator.share({ files }); return true; }
      catch (error) { if ((error as DOMException)?.name === 'AbortError') return false; console.warn('Built-in sharing failed', error); }
    }
    const { uri } = await Filesystem.writeFile({ ...SHARED, data });
    try { await Share.share({ files: [uri], dialogTitle: title }); return true; }
    catch (error) { if (/cancel/i.test(String((error as Error)?.message))) return false; throw error; }
  },
  async forgetPicture() { await Filesystem.deleteFile(SHARED).catch(() => undefined); }, // Nothing was shared.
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

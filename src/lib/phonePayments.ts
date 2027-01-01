/** What paying by QR needs from the phone; a browser on a computer has none of it. */
export interface PhonePayments {
  /** Puts a PNG (data URL) into the phone's photo library. Rejects when the owner refuses access. */
  savePicture(image: string): Promise<void>;
  /** False when no app took over, most likely because it is not installed. */
  openApp(url: string): Promise<boolean>;
}

/** What paying by QR needs from the phone; a browser on a computer has none of it. */
export interface PhonePayments {
  /** Hands a PNG (data URL) to an app the owner picks. False when the phone reports that none took it, which it may also do wrongly. */
  sharePicture(image: string, title: string): Promise<boolean>;
  /** Removes the copy that sharing needed. */
  forgetPicture(): Promise<void>;
  /** Puts a PNG (data URL) into the phone's photo library. Rejects when the owner refuses access. */
  savePicture(image: string): Promise<void>;
  /** False when no app took over, most likely because it is not installed. */
  openApp(url: string): Promise<boolean>;
}

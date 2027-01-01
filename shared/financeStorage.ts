export const SHEET_ERROR_CODES = ['SHEET_RECONNECT', 'SHEET_UNAVAILABLE', 'SHEET_MISSING', 'SHEET_DAMAGED', 'SHEET_API_DISABLED', 'SHEET_WRONG_ACCOUNT', 'SHEET_DENIED', 'SHEET_FAILED'] as const;
export type SheetErrorCode = (typeof SHEET_ERROR_CODES)[number];
export const isSheetErrorCode = (value: unknown): value is SheetErrorCode => SHEET_ERROR_CODES.includes(value as SheetErrorCode);

/** The sheet itself cannot be used until its owner acts, so another copy may replace it. */
export const needsOwnerAction = (code: unknown) => code === 'SHEET_RECONNECT' || code === 'SHEET_MISSING' || code === 'SHEET_DAMAGED';

export interface StorageStatus {
  available: boolean;
  mode: 'app' | 'sheet';
  email: string | null;
  url: string | null;
  lastSavedAt: string | null;
  trashed: boolean;
  /** The newest entries are still on their way from the RoFinance server to the sheet. */
  waiting?: boolean;
}

const MESSAGES: Record<SheetErrorCode, [string, string]> = {
  SHEET_RECONNECT: ['Google đã ngắt quyền ghi. Hãy kết nối lại.', 'Google access has ended. Please reconnect.'],
  SHEET_UNAVAILABLE: ['Google Sheet chưa phản hồi. Thử lại sau ít phút.', 'Google Sheets is not responding. Try again in a few minutes.'],
  SHEET_MISSING: ['Không tìm thấy file Google Sheet. Hãy kiểm tra Thùng rác trong Google Drive.', 'The spreadsheet was not found. Check the trash in Google Drive.'],
  SHEET_DAMAGED: ['Tab dữ liệu trong Google Sheet đã bị sửa nên không đọc được. Trong Google Sheet, mở Tệp → Lịch sử phiên bản để khôi phục.', 'The data tab was changed and cannot be read. In Google Sheets, use File → Version history to restore it.'],
  SHEET_API_DISABLED: ['Máy chủ RoFinance chưa bật Google Sheets API. Dữ liệu của bạn chưa bị chuyển.', 'The Google Sheets API is not enabled for RoFinance. Your data was not moved.'],
  SHEET_WRONG_ACCOUNT: ['Hãy chọn đúng tài khoản Google bạn dùng để đăng nhập RoFinance.', 'Choose the same Google account you use for RoFinance.'],
  SHEET_DENIED: ['Bạn chưa cho phép RoFinance tạo file trong Google Drive. Khi Google hỏi, hãy đánh dấu ô quyền đó.', 'RoFinance was not allowed to create a Drive file. Tick that permission when Google asks.'],
  SHEET_FAILED: ['Chưa chuyển được sang Google Sheet. Dữ liệu vẫn ở nơi cũ.', 'Could not move to Google Sheets. Your data is still where it was.'],
};
export const sheetMessage = (code: SheetErrorCode, language: 'vi' | 'en' = 'vi') => MESSAGES[code][language === 'en' ? 1 : 0];

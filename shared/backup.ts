export const backupFileLimitBytes = 512 * 1024 * 1024;
export const backupFileLimitLabel = '512 MiB';
export const encryptedBackupMagic = 'pulsete.backup.v3\n';
export const minBackupPasswordLength = 12;
export const maxBackupPasswordLength = 1024;

// Count Unicode characters for the minimum. Keep the password itself exact, including spaces.
export const backupPasswordError = (password: string): string | undefined => {
  if (password.length > maxBackupPasswordLength) return 'That password is too long.';
  if (/[\r\n\uD800-\uDFFF]/u.test(password)) return 'Use a single line of text for the password.';
  if (Array.from(password.trim()).length < minBackupPasswordLength) {
    return `Use at least ${minBackupPasswordLength} characters for your backup password.`;
  }
};

// The local import request has a 2-byte length, UTF-8 password, then the original file.
// This keeps passwords out of URLs and headers without base64-encoding a large upload.
export const protectedUploadType = 'application/vnd.pulsete.backup-with-password';
export const maxPasswordBytes = maxBackupPasswordLength * 3;

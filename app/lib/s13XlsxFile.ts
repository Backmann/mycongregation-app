import JSZip from 'jszip';
import { Platform } from 'react-native';
import * as Sharing from 'expo-sharing';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** The workbook's files (lib/s13Xlsx.ts) as the bytes of one .xlsx. */
export async function zipXlsx(parts: Record<string, string>): Promise<Uint8Array> {
  const zip = new JSZip();
  // The content types first, as Excel writes them.
  for (const [path, text] of Object.entries(parts)) zip.file(path, text);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/**
 * Hand the file to the person: a download in the browser; on a phone, the
 * share sheet (save to files, send to oneself).
 *
 * expo-file-system is not in package.json: it comes with expo itself and is
 * built into the installed app (autolinked). Declaring it would change the
 * fingerprint and cut the installed APKs off from updates. It is required
 * here, at the moment of saving, never at the top of a file: a build
 * without its native part loses the button, not the screen
 * (scripts/check-s13-xlsx.mjs, as scripts/check-keep-awake.mjs).
 */
export async function saveXlsx(bytes: Uint8Array, fileName: string): Promise<void> {
  if (Platform.OS === 'web') {
    const blob = new Blob([bytes as BlobPart], { type: XLSX });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    // Kept a moment: removed at once, some browsers drop the file's name.
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 1000);
    return;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('expo-file-system') as typeof import('expo-file-system');
  const file = new fs.File(fs.Paths.cache, fileName);
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  await Sharing.shareAsync(file.uri, {
    mimeType: XLSX,
    dialogTitle: fileName,
    UTI: 'org.openxmlformats.spreadsheetml.sheet',
  });
}

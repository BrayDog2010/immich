import { DateTime } from 'luxon';
import path from 'node:path';
import { FamilyRenameStyle } from 'src/enum.js';

export const FAMILY_MANIFEST_FILENAME = '.immich-family.json';
export const FAMILY_ACCOUNT_EMAIL = 'family@immich.invalid';
export const FAMILY_ACCOUNT_NAME = 'Family';
export const FAMILY_LIBRARY_NAME = 'Family';
export const FAMILY_LIBRARY_EXCLUSION_PATTERNS = [
  '**/@eaDir/**',
  '**/._*',
  '**/#recycle/**',
  '**/#snapshot/**',
  '**/.stversions/**',
  '**/.stfolder/**',
];
export const FAMILY_MAX_FILENAME_BYTES = 143;
const FAMILY_MAX_FOLDER_NAME_BYTES = 255;
const FAMILY_MAX_EXTENSION_BYTES = 16;

const INVALID_CHARACTERS = new Set(['"', '*', '/', ':', '<', '>', '?', '\\', '|']);
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
const LEADING_DOTS_AND_SPACES = /^[\s.]+/;
const TRAILING_DOTS_AND_SPACES = /[\s.]+$/;

export interface FamilyFilename {
  base: string;
  extension: string;
}

const isInvalidCharacter = (character: string) => {
  const code = character.codePointAt(0) ?? 0;
  return code < 0x20 || code === 0x7f || INVALID_CHARACTERS.has(character);
};

export const toSafeName = (value: string) =>
  Array.from(value.normalize('NFC'), (character) => (isInvalidCharacter(character) ? '_' : character))
    .join('')
    .replace(LEADING_DOTS_AND_SPACES, '')
    .replace(TRAILING_DOTS_AND_SPACES, '');

export const truncateToBytes = (value: string, maxBytes: number) => {
  let result = '';
  let bytes = 0;
  for (const character of value) {
    const size = Buffer.byteLength(character);
    if (bytes + size > maxBytes) {
      break;
    }
    result += character;
    bytes += size;
  }
  return result;
};

export const toComparableName = (name: string) => name.normalize('NFC').toLowerCase();

export const getFamilyFilename = (originalFileName: string, fallback: string): FamilyFilename => {
  const normalized = originalFileName.normalize('NFC');
  const extension = path.extname(normalized);
  const safeExtension = truncateToBytes(toSafeName(extension.slice(1)), FAMILY_MAX_EXTENSION_BYTES);
  let base = toSafeName(normalized.slice(0, normalized.length - extension.length));
  if (WINDOWS_RESERVED_NAMES.test(base)) {
    base += '_';
  }

  return { base: base || fallback, extension: safeExtension ? `.${safeExtension}` : '' };
};

export const toLetterSuffix = (index: number) => {
  let remaining = index;
  let letters = '';
  while (remaining > 0) {
    remaining--;
    letters = String.fromCodePoint(0x61 + (remaining % 26)) + letters;
    remaining = Math.floor(remaining / 26);
  }
  return letters;
};

export const getFamilyRenameSuffix = (style: FamilyRenameStyle, takenAt: Date, attempt: number) => {
  if (attempt === 0) {
    return '';
  }

  const time = DateTime.fromJSDate(takenAt, { zone: 'UTC' });
  if (style === FamilyRenameStyle.Time && time.isValid) {
    const hoursAndMinutes = time.toFormat('HHmm');
    return attempt === 1 ? `_${hoursAndMinutes}` : `_${hoursAndMinutes}_${attempt - 1}`;
  }

  if (style === FamilyRenameStyle.Letter) {
    return `_${toLetterSuffix(attempt)}`;
  }

  return `_${attempt}`;
};

export const getFamilyCandidateName = ({ base, extension }: FamilyFilename, suffix: string) => {
  const available = FAMILY_MAX_FILENAME_BYTES - Buffer.byteLength(suffix + extension);
  return `${truncateToBytes(base, available)}${suffix}${extension}`;
};

export const getFamilyFolder = (localDateTime: Date) => {
  const date = DateTime.fromJSDate(localDateTime, { zone: 'UTC' });
  return date.isValid ? path.posix.join(date.toFormat('yyyy'), date.toFormat('MM')) : 'unknown-date';
};

export const getFamilyTemplateLocation = (rendered: string) => {
  const segments = rendered
    .split('/')
    .map((segment) => truncateToBytes(toSafeName(segment), FAMILY_MAX_FOLDER_NAME_BYTES))
    .map((segment) => (WINDOWS_RESERVED_NAMES.test(segment) ? `${segment}_` : segment))
    .filter((segment) => segment.length > 0);
  const base = segments.pop();
  return base ? { folder: path.posix.join(...segments), base } : null;
};

const DATE_FOLDER_SEPARATORS = /[\s._-]+/;
const DATE_FOLDER_TOKENS = [
  /^(19|20)\d{2}$/,
  /^(0?[1-9]|[12]\d|3[01])$/,
  /^(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])?$/,
  /^w\d{1,2}$/i,
  /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)$/i,
];

export const isDateFolderName = (name: string) => {
  const tokens = name.split(DATE_FOLDER_SEPARATORS).filter((token) => token.length > 0);
  return tokens.length > 0 && tokens.every((token) => DATE_FOLDER_TOKENS.some((pattern) => pattern.test(token)));
};

export const isDateFolderPath = (folder: string) => {
  const names = folder.split('/').filter((name) => name.length > 0 && name !== '.');
  return names.length > 0 && names.every((name) => isDateFolderName(name));
};

export const getDateFolderYear = (folder: string) => {
  for (const name of folder.split('/')) {
    for (const token of name.split(DATE_FOLDER_SEPARATORS)) {
      const year = /^(?:19|20)\d{2}/.exec(token)?.[0];
      if (year && DATE_FOLDER_TOKENS.some((pattern) => pattern.test(token))) {
        return year;
      }
    }
  }

  return null;
};

export const getNextFamilySyncAt = (lastSyncAt: string, intervalDays: number) =>
  DateTime.fromISO(lastSyncAt).plus({ days: intervalDays });

export const isFamilySyncDue = (lastSyncAt: string | undefined, intervalDays: number, now: DateTime = DateTime.now()) =>
  !lastSyncAt || getNextFamilySyncAt(lastSyncAt, intervalDays) <= now;

export const isSameOrInside = (parent: string, child: string) => {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

import { DateTime } from 'luxon';
import { FamilyRenameStyle } from 'src/enum.js';
import {
  FAMILY_MAX_FILENAME_BYTES,
  getDateFolderYear,
  getFamilyCandidateName,
  getFamilyFilename,
  getFamilyFolder,
  getFamilyRenameSuffix,
  getFamilyTemplateLocation,
  isDateFolderName,
  isDateFolderPath,
  isFamilySyncDue,
  isSameOrInside,
  toLetterSuffix,
} from 'src/utils/family.js';

const combiningAcute = String.fromCodePoint(0x3_01);

describe('family folder utils', () => {
  describe(isDateFolderName.name, () => {
    it.each([
      '2004',
      '2004_04_09',
      '2004-04-09',
      '20040409',
      '2024-05',
      '05',
      '5',
      '17',
      'May',
      'February-03',
      '2022-Feb-03',
      '2024-W12',
      '05-17',
    ])('should treat %s as a date', (name) => {
      expect(isDateFolderName(name)).toBe(true);
    });

    it.each(['Christmas', '2019 Christmas', 'Vacation 2019', 'unknown-date', 'Other', '32', '1850', 'IMG', ''])(
      'should not treat %s as a date',
      (name) => {
        expect(isDateFolderName(name)).toBe(false);
      },
    );
  });

  describe(getDateFolderYear.name, () => {
    it.each([
      { folder: '2004/2004_04_09', expected: '2004' },
      { folder: '20040409', expected: '2004' },
      { folder: 'May/17', expected: null },
      { folder: '2019/Christmas', expected: '2019' },
    ])('should find $expected in $folder', ({ folder, expected }) => {
      expect(getDateFolderYear(folder)).toBe(expected);
    });
  });

  describe(isDateFolderPath.name, () => {
    it.each([
      { folder: '2004/2004_04_09', expected: true },
      { folder: '2024/05/17', expected: true },
      { folder: '2019/Christmas', expected: false },
      { folder: '.', expected: false },
      { folder: '', expected: false },
    ])('should return $expected for $folder', ({ folder, expected }) => {
      expect(isDateFolderPath(folder)).toBe(expected);
    });
  });

  describe(getFamilyTemplateLocation.name, () => {
    it.each([
      { rendered: '2024/2024-05-17/IMG_0001', expected: { folder: '2024/2024-05-17', base: 'IMG_0001' } },
      { rendered: 'IMG_0001', expected: { folder: '.', base: 'IMG_0001' } },
      { rendered: '../../etc/IMG_0001', expected: { folder: 'etc', base: 'IMG_0001' } },
      { rendered: '2024/ /Trip: Day 1./IMG_0001', expected: { folder: '2024/Trip_ Day 1', base: 'IMG_0001' } },
      { rendered: 'CON/IMG_0001', expected: { folder: 'CON_', base: 'IMG_0001' } },
      { rendered: '2024/', expected: { folder: '.', base: '2024' } },
      { rendered: '/../', expected: null },
    ])('should turn $rendered into $expected', ({ rendered, expected }) => {
      expect(getFamilyTemplateLocation(rendered)).toEqual(expected);
    });
  });

  describe(getFamilyFilename.name, () => {
    it.each([
      { input: 'IMG_0001.JPG', base: 'IMG_0001', extension: '.JPG' },
      { input: 'a:b*c?.jpg', base: 'a_b_c_', extension: '.jpg' },
      { input: 'holiday. .jpg', base: 'holiday', extension: '.jpg' },
      { input: '  .hidden photo.png', base: 'hidden photo', extension: '.png' },
      { input: 'CON.jpg', base: 'CON_', extension: '.jpg' },
      { input: `Cafe${combiningAcute}.heic`, base: 'Café', extension: '.heic' },
      { input: 'tab\tname.jpg', base: 'tab_name', extension: '.jpg' },
      { input: 'no-extension', base: 'no-extension', extension: '' },
    ])('should turn $input into $base$extension', ({ input, base, extension }) => {
      expect(getFamilyFilename(input, 'asset-id')).toEqual({ base, extension });
    });

    it('should fall back to the asset id when nothing is left of the name', () => {
      expect(getFamilyFilename('...', 'asset-id')).toEqual({ base: 'asset-id', extension: '' });
    });
  });

  describe(getFamilyRenameSuffix.name, () => {
    const takenAt = new Date('2024-05-17T12:12:00.000Z');

    it.each([
      { style: FamilyRenameStyle.Number, attempt: 0, expected: '' },
      { style: FamilyRenameStyle.Number, attempt: 1, expected: '_1' },
      { style: FamilyRenameStyle.Number, attempt: 2, expected: '_2' },
      { style: FamilyRenameStyle.Letter, attempt: 0, expected: '' },
      { style: FamilyRenameStyle.Letter, attempt: 1, expected: '_a' },
      { style: FamilyRenameStyle.Letter, attempt: 2, expected: '_b' },
      { style: FamilyRenameStyle.Time, attempt: 0, expected: '' },
      { style: FamilyRenameStyle.Time, attempt: 1, expected: '_1212' },
      { style: FamilyRenameStyle.Time, attempt: 2, expected: '_1212_1' },
    ])('should add $expected for $style attempt $attempt', ({ style, attempt, expected }) => {
      expect(getFamilyRenameSuffix(style, takenAt, attempt)).toBe(expected);
    });

    it('should write the time with hours from 00 to 23 and no separator', () => {
      expect(getFamilyRenameSuffix(FamilyRenameStyle.Time, new Date('2024-05-17T21:05:00.000Z'), 1)).toBe('_2105');
      expect(getFamilyRenameSuffix(FamilyRenameStyle.Time, new Date('2024-05-17T00:07:00.000Z'), 1)).toBe('_0007');
    });

    it('should fall back to a number when the time taken is unknown', () => {
      expect(getFamilyRenameSuffix(FamilyRenameStyle.Time, new Date(NaN), 1)).toBe('_1');
    });
  });

  describe(toLetterSuffix.name, () => {
    it.each([
      { index: 1, expected: 'a' },
      { index: 26, expected: 'z' },
      { index: 27, expected: 'aa' },
      { index: 28, expected: 'ab' },
      { index: 53, expected: 'ba' },
    ])('should turn $index into $expected', ({ index, expected }) => {
      expect(toLetterSuffix(index)).toBe(expected);
    });
  });

  describe(getFamilyCandidateName.name, () => {
    it('should add the suffix before the extension', () => {
      expect(getFamilyCandidateName({ base: 'IMG_0001', extension: '.JPG' }, '_1212')).toBe('IMG_0001_1212.JPG');
    });

    it('should shorten a long name and keep the suffix and extension', () => {
      const name = getFamilyCandidateName({ base: 'é'.repeat(200), extension: '.jpg' }, '_1212_1');

      expect(Buffer.byteLength(name)).toBeLessThanOrEqual(FAMILY_MAX_FILENAME_BYTES);
      expect(name.endsWith('_1212_1.jpg')).toBe(true);
    });
  });

  describe(getFamilyFolder.name, () => {
    it('should use the local year and month', () => {
      expect(getFamilyFolder(new Date('2024-05-31T23:30:00.000Z'))).toBe('2024/05');
    });
  });

  describe(isFamilySyncDue.name, () => {
    const now = DateTime.fromISO('2024-03-01T00:00:00.000Z');

    it('should be due when it never ran', () => {
      expect(isFamilySyncDue(undefined, 30, now)).toBe(true);
    });

    it('should not be due before the interval passed', () => {
      expect(isFamilySyncDue(now.minus({ days: 29 }).toISO()!, 30, now)).toBe(false);
    });

    it('should be due once the interval passed', () => {
      expect(isFamilySyncDue(now.minus({ days: 30 }).toISO()!, 30, now)).toBe(true);
    });
  });

  describe(isSameOrInside.name, () => {
    it.each([
      { parent: '/data', child: '/data', expected: true },
      { parent: '/data', child: '/data/family', expected: true },
      { parent: '/', child: '/data', expected: true },
      { parent: '/data', child: '/family', expected: false },
      { parent: '/data', child: '/data-family', expected: false },
    ])('should return $expected for $child in $parent', ({ parent, child, expected }) => {
      expect(isSameOrInside(parent, child)).toBe(expected);
    });
  });
});

import { StorageCore } from 'src/cores/storage.core.js';
import { defaults, type SystemConfig } from 'src/dtos/config.dto.js';
import {
  AssetFileType,
  AssetVisibility,
  ChecksumAlgorithm,
  FamilyRenameStyle,
  ImageFormat,
  JobName,
  JobStatus,
  SystemMetadataKey,
} from 'src/enum.js';
import { FamilyService } from 'src/services/family.service.js';
import type { FamilyLibraryState, FamilySyncState } from 'src/types.js';
import { factory } from 'test/small.factory.js';
import { ServiceMocks, makeStream, newTestService } from 'test/utils.js';

const mom = { id: factory.uuid(), name: 'Mom', email: 'mom@example.com' };
const dad = { id: factory.uuid(), name: 'Dad Smith', email: 'dad@example.com' };
const familyAccount = { id: factory.uuid(), name: 'Family', email: 'family@immich.invalid' };
const familyLibraryId = factory.uuid();
const copiedAt = new Date('2024-06-01T08:00:00.000Z');

const takenAt = (time: string) => new Date(`2024-05-17T${time}:00.000Z`);

type FamilyAssetRow = {
  id: string;
  ownerId: string;
  checksum: Buffer;
  originalPath: string;
  originalFileName: string;
  localDateTime: Date;
  fileModifiedAt: Date;
  motionId: string | null;
  motionChecksum: Buffer | null;
  motionOriginalPath: string | null;
  motionOriginalFileName: string | null;
  motionFileModifiedAt: Date | null;
};

const makeAsset = (overrides: Partial<FamilyAssetRow> = {}): FamilyAssetRow => ({
  id: factory.uuid(),
  ownerId: mom.id,
  checksum: Buffer.from('photo-1'),
  originalPath: '/data/library/mom/IMG_0001.JPG',
  originalFileName: 'IMG_0001.JPG',
  localDateTime: new Date('2024-05-17T10:00:00.000Z'),
  fileModifiedAt: new Date('2024-05-17T10:00:00.000Z'),
  motionId: null,
  motionChecksum: null,
  motionOriginalPath: null,
  motionOriginalFileName: null,
  motionFileModifiedAt: null,
  ...overrides,
});

const makeLivePhoto = (overrides: Partial<FamilyAssetRow> = {}) =>
  makeAsset({
    checksum: Buffer.from('live-photo-1'),
    originalPath: '/data/library/mom/IMG_0001.HEIC',
    originalFileName: 'IMG_0001.HEIC',
    motionId: factory.uuid(),
    motionChecksum: Buffer.from('live-video-1'),
    motionOriginalPath: '/data/library/mom/IMG_0001.MOV',
    motionOriginalFileName: 'IMG_0001.MOV',
    motionFileModifiedAt: new Date('2024-05-17T10:00:03.000Z'),
    ...overrides,
  });

describe(FamilyService.name, () => {
  let sut: FamilyService;
  let mocks: ServiceMocks;

  const setup = ({
    family = {},
    state = null,
    library = { userId: familyAccount.id, libraryId: familyLibraryId },
  }: {
    family?: Partial<SystemConfig['family']>;
    state?: FamilySyncState | null;
    library?: FamilyLibraryState | null;
  } = {}) => {
    mocks.systemMetadata.get.mockImplementation((key: SystemMetadataKey) => {
      if (key === SystemMetadataKey.SystemConfig) {
        return Promise.resolve({ family: { enabled: true, ...family } });
      }
      if (key === SystemMetadataKey.FamilySyncState) {
        return Promise.resolve(state);
      }
      if (key === SystemMetadataKey.FamilyLibrary) {
        return Promise.resolve(library);
      }
      return Promise.resolve(null);
    });
    mocks.user.getList.mockResolvedValue([mom, dad] as never);
    mocks.user.get.mockResolvedValue(familyAccount as never);
    mocks.library.get.mockResolvedValue({ id: familyLibraryId, importPaths: ['/family'] } as never);
    mocks.assetJob.getForFamilyLibrary.mockResolvedValue([]);
    mocks.assetJob.getFilesForFamilyLibrary.mockResolvedValue([]);
    mocks.asset.cloneIntoLibrary.mockResolvedValue();
    mocks.storage.stat.mockResolvedValue({ mtime: copiedAt } as never);
    mocks.storage.link.mockResolvedValue();
    mocks.storage.checkFileExists.mockImplementation((path: string) =>
      Promise.resolve(path !== '/family/.immich-family.json'),
    );
    mocks.storage.readdir.mockResolvedValue([]);
    mocks.storage.copyFile.mockResolvedValue();
    mocks.storage.rename.mockResolvedValue();
    mocks.storage.utimes.mockResolvedValue();
    mocks.storage.createOrOverwriteFile.mockResolvedValue();
  };

  const imported = () => mocks.asset.cloneIntoLibrary.mock.calls.map(([clone]) => clone);

  const renamedTo = () => mocks.storage.rename.mock.calls.map(([, target]) => target);

  const getSavedManifest = () => {
    const calls = mocks.storage.createOrOverwriteFile.mock.calls;
    return JSON.parse(calls.at(-1)![1].toString());
  };

  beforeEach(() => {
    ({ sut, mocks } = newTestService(FamilyService));
  });

  it('should work', () => {
    expect(sut).toBeDefined();
  });

  describe('handleFamilySync', () => {
    it('should skip when the family folder is disabled', async () => {
      setup({ family: { enabled: false } });

      await expect(sut.handleFamilySync({})).resolves.toBe(JobStatus.Skipped);

      expect(mocks.storage.copyFile).not.toHaveBeenCalled();
    });

    it('should skip when the last sync is more recent than the interval', async () => {
      setup({ state: { lastSyncAt: new Date().toISOString() } });

      await expect(sut.handleFamilySync({})).resolves.toBe(JobStatus.Skipped);

      expect(mocks.assetJob.streamForFamilySync).not.toHaveBeenCalled();
    });

    it('should sync a recent folder again when forced', async () => {
      setup({ state: { lastSyncAt: new Date().toISOString() } });
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([]));

      await expect(sut.handleFamilySync({ force: true })).resolves.toBe(JobStatus.Success);
    });

    it('should explain a missing folder', async () => {
      setup();
      mocks.storage.checkFileExists.mockResolvedValue(false);

      await expect(sut.handleFamilySync({})).resolves.toBe(JobStatus.Failed);

      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(SystemMetadataKey.FamilySyncState, {
        error: expect.stringContaining('mount a folder from the host at /family'),
      });
      expect(mocks.storage.copyFile).not.toHaveBeenCalled();
    });

    it('should copy a photo into a year and month folder', async () => {
      setup();
      const asset = makeAsset({});
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([asset]));

      await expect(sut.handleFamilySync({})).resolves.toBe(JobStatus.Success);

      expect(mocks.storage.mkdirSync).toHaveBeenCalledWith('/family/2024/05');
      expect(mocks.storage.copyFile).toHaveBeenCalledWith(asset.originalPath, '/family/2024/05/.IMG_0001.JPG.partial');
      expect(mocks.storage.rename).toHaveBeenCalledWith(
        '/family/2024/05/.IMG_0001.JPG.partial',
        '/family/2024/05/IMG_0001.JPG',
      );
      expect(mocks.storage.utimes).toHaveBeenCalledWith(
        '/family/2024/05/IMG_0001.JPG',
        asset.fileModifiedAt,
        asset.fileModifiedAt,
      );
      expect(getSavedManifest()).toEqual({
        version: 1,
        files: { [asset.checksum.toString('hex')]: '2024/05/IMG_0001.JPG' },
      });
      expect(mocks.storage.rename).toHaveBeenCalledWith(
        '/family/.immich-family.json.partial',
        '/family/.immich-family.json',
      );
      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(SystemMetadataKey.FamilySyncState, {
        lastSyncAt: expect.any(String),
        copied: 1,
        skipped: 0,
        failed: 0,
      });
    });

    it('should not copy a photo that an earlier sync copied', async () => {
      setup();
      const asset = makeAsset({});
      mocks.storage.checkFileExists.mockResolvedValue(true);
      mocks.storage.readJsonFile.mockResolvedValue({
        files: { [asset.checksum.toString('hex')]: '2024/05/IMG_0001.JPG' },
      });
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([asset]));

      await expect(sut.handleFamilySync({})).resolves.toBe(JobStatus.Success);

      expect(mocks.storage.copyFile).not.toHaveBeenCalled();
      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(
        SystemMetadataKey.FamilySyncState,
        expect.objectContaining({ copied: 0, skipped: 1 }),
      );
    });

    it('should refuse to sync when the manifest is unreadable', async () => {
      setup();
      mocks.storage.checkFileExists.mockResolvedValue(true);
      mocks.storage.readJsonFile.mockRejectedValue(new SyntaxError('Unexpected end of JSON input'));

      await expect(sut.handleFamilySync({})).resolves.toBe(JobStatus.Failed);

      expect(mocks.assetJob.streamForFamilySync).not.toHaveBeenCalled();
      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(SystemMetadataKey.FamilySyncState, {
        error: expect.stringContaining('/family/.immich-family.json'),
      });
    });

    it('should copy a photo two people both have only once', async () => {
      setup();
      mocks.assetJob.streamForFamilySync.mockReturnValue(
        makeStream([makeAsset({}), makeAsset({ ownerId: dad.id, originalFileName: 'IMG_9999.JPG' })]),
      );

      await sut.handleFamilySync({});

      expect(mocks.storage.copyFile).toHaveBeenCalledTimes(1);
      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(
        SystemMetadataKey.FamilySyncState,
        expect.objectContaining({ copied: 1, skipped: 1 }),
      );
    });

    it('should keep both files when two different photos have the same name', async () => {
      setup();
      mocks.storage.readdir.mockResolvedValue(['img_0001.jpg']);
      mocks.assetJob.streamForFamilySync.mockReturnValue(
        makeStream([
          makeAsset({ checksum: Buffer.from('photo-1') }),
          makeAsset({ ownerId: dad.id, checksum: Buffer.from('photo-2') }),
          makeAsset({ ownerId: dad.id, checksum: Buffer.from('photo-3') }),
        ]),
      );

      await sut.handleFamilySync({});

      expect(renamedTo()).toEqual([
        '/family/2024/05/IMG_0001_1.JPG',
        '/family/2024/05/IMG_0001_2.JPG',
        '/family/2024/05/IMG_0001_3.JPG',
        '/family/.immich-family.json',
      ]);
      expect(renamedTo().join(',')).not.toContain('Mom');
    });

    it.each([
      { renameStyle: FamilyRenameStyle.Letter, expected: ['IMG_0001_a.JPG', 'IMG_0001_b.JPG'] },
      { renameStyle: FamilyRenameStyle.Time, expected: ['IMG_0001_1000.JPG', 'IMG_0001_1000_1.JPG'] },
    ])('should rename clashing files with the $renameStyle style', async ({ renameStyle, expected }) => {
      setup({ family: { renameStyle } });
      mocks.storage.readdir.mockResolvedValue(['IMG_0001.JPG']);
      mocks.assetJob.streamForFamilySync.mockReturnValue(
        makeStream([
          makeAsset({ checksum: Buffer.from('photo-2') }),
          makeAsset({ ownerId: dad.id, checksum: Buffer.from('photo-3') }),
        ]),
      );

      await sut.handleFamilySync({});

      expect(renamedTo()).toEqual([
        ...expected.map((name) => `/family/2024/05/${name}`),
        '/family/.immich-family.json',
      ]);
    });

    it('should not copy the photos of blocked people', async () => {
      setup({ family: { excludedUserIds: [dad.id] } });
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([]));

      await sut.handleFamilySync({});

      expect(mocks.assetJob.streamForFamilySync).toHaveBeenCalledWith([mom.id]);
    });

    it('should not query assets when everyone is blocked', async () => {
      setup({ family: { excludedUserIds: [mom.id, dad.id] } });

      await expect(sut.handleFamilySync({})).resolves.toBe(JobStatus.Success);

      expect(mocks.assetJob.streamForFamilySync).not.toHaveBeenCalled();
    });

    it('should count a file that cannot be copied and continue', async () => {
      setup();
      mocks.storage.copyFile.mockRejectedValueOnce(new Error('EACCES'));
      mocks.assetJob.streamForFamilySync.mockReturnValue(
        makeStream([makeAsset({}), makeAsset({ checksum: Buffer.from('photo-2'), originalFileName: 'IMG_0002.JPG' })]),
      );

      await sut.handleFamilySync({});

      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(
        SystemMetadataKey.FamilySyncState,
        expect.objectContaining({ copied: 1, failed: 1 }),
      );
    });
  });

  describe('handleFamilySync with the time rename style', () => {
    it('should use the time each photo was taken', async () => {
      setup({ family: { renameStyle: FamilyRenameStyle.Time } });
      mocks.storage.readdir.mockResolvedValue(['IMG_0001.JPG']);
      mocks.assetJob.streamForFamilySync.mockReturnValue(
        makeStream([
          makeAsset({ checksum: Buffer.from('photo-2'), localDateTime: takenAt('10:00') }),
          makeAsset({ ownerId: dad.id, checksum: Buffer.from('photo-3'), localDateTime: takenAt('15:30') }),
          makeAsset({ ownerId: dad.id, checksum: Buffer.from('photo-4'), localDateTime: takenAt('21:05') }),
        ]),
      );

      await sut.handleFamilySync({});

      expect(renamedTo()).toEqual([
        '/family/2024/05/IMG_0001_1000.JPG',
        '/family/2024/05/IMG_0001_1530.JPG',
        '/family/2024/05/IMG_0001_2105.JPG',
        '/family/.immich-family.json',
      ]);
    });

    it('should only add a number when another copy was taken in the same minute', async () => {
      setup({ family: { renameStyle: FamilyRenameStyle.Time } });
      mocks.assetJob.streamForFamilySync.mockReturnValue(
        makeStream([
          makeAsset({ checksum: Buffer.from('photo-1'), localDateTime: takenAt('12:12') }),
          makeAsset({ checksum: Buffer.from('photo-2'), localDateTime: takenAt('12:12') }),
          makeAsset({ checksum: Buffer.from('photo-3'), localDateTime: takenAt('12:12') }),
        ]),
      );

      await sut.handleFamilySync({});

      expect(renamedTo()).toEqual([
        '/family/2024/05/IMG_0001.JPG',
        '/family/2024/05/IMG_0001_1212.JPG',
        '/family/2024/05/IMG_0001_1212_1.JPG',
        '/family/.immich-family.json',
      ]);
    });
  });

  describe('handleFamilySync with live photos', () => {
    it('should copy the video of a live photo with the same name as the photo', async () => {
      setup();
      const livePhoto = makeLivePhoto();
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([livePhoto]));

      await sut.handleFamilySync({});

      expect(mocks.storage.copyFile).toHaveBeenCalledWith(
        livePhoto.motionOriginalPath,
        '/family/2024/05/.IMG_0001.MOV.partial',
      );
      expect(renamedTo()).toEqual([
        '/family/2024/05/IMG_0001.HEIC',
        '/family/2024/05/IMG_0001.MOV',
        '/family/.immich-family.json',
      ]);
      expect(mocks.storage.utimes).toHaveBeenCalledWith(
        '/family/2024/05/IMG_0001.MOV',
        livePhoto.motionFileModifiedAt,
        livePhoto.motionFileModifiedAt,
      );
      expect(getSavedManifest().files).toEqual({
        [livePhoto.checksum.toString('hex')]: '2024/05/IMG_0001.HEIC',
        [livePhoto.motionChecksum!.toString('hex')]: '2024/05/IMG_0001.MOV',
      });
      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(
        SystemMetadataKey.FamilySyncState,
        expect.objectContaining({ copied: 2, skipped: 0, failed: 0 }),
      );
    });

    it('should rename the photo and its video together when only the video name is taken', async () => {
      setup();
      mocks.storage.readdir.mockResolvedValue(['img_0001.mov']);
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([makeLivePhoto()]));

      await sut.handleFamilySync({});

      expect(renamedTo()).toEqual([
        '/family/2024/05/IMG_0001_1.HEIC',
        '/family/2024/05/IMG_0001_1.MOV',
        '/family/.immich-family.json',
      ]);
    });

    it('should add a missing video next to a live photo that an earlier sync copied', async () => {
      setup();
      const livePhoto = makeLivePhoto();
      mocks.storage.checkFileExists.mockResolvedValue(true);
      mocks.storage.readJsonFile.mockResolvedValue({
        files: { [livePhoto.checksum.toString('hex')]: '2024/05/IMG_0001_Dad-Smith.HEIC' },
      });
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([livePhoto]));

      await sut.handleFamilySync({});

      expect(mocks.storage.copyFile).toHaveBeenCalledTimes(1);
      expect(renamedTo()).toEqual(['/family/2024/05/IMG_0001_Dad-Smith.MOV', '/family/.immich-family.json']);
      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(
        SystemMetadataKey.FamilySyncState,
        expect.objectContaining({ copied: 1, skipped: 0 }),
      );
    });

    it('should skip a live photo when the photo and the video were both copied', async () => {
      setup();
      const livePhoto = makeLivePhoto();
      mocks.storage.checkFileExists.mockResolvedValue(true);
      mocks.storage.readJsonFile.mockResolvedValue({
        files: {
          [livePhoto.checksum.toString('hex')]: '2024/05/IMG_0001.HEIC',
          [livePhoto.motionChecksum!.toString('hex')]: '2024/05/IMG_0001.MOV',
        },
      });
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([livePhoto]));

      await sut.handleFamilySync({});

      expect(mocks.storage.copyFile).not.toHaveBeenCalled();
      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(
        SystemMetadataKey.FamilySyncState,
        expect.objectContaining({ copied: 0, skipped: 1 }),
      );
    });

    it('should not copy the video Immich extracted from an Android motion photo', async () => {
      setup();
      mocks.assetJob.streamForFamilySync.mockReturnValue(
        makeStream([
          makeLivePhoto({
            originalPath: '/data/library/mom/PXL_0001.MP.jpg',
            originalFileName: 'PXL_0001.MP.jpg',
            motionOriginalPath: StorageCore.getAndroidMotionPath(
              { id: factory.uuid(), ownerId: mom.id },
              factory.uuid(),
            ),
            motionOriginalFileName: 'PXL_0001.MP.mp4',
          }),
        ]),
      );

      await sut.handleFamilySync({});

      expect(renamedTo()).toEqual(['/family/2024/05/PXL_0001.MP.jpg', '/family/.immich-family.json']);
    });

    it('should remember the photo when its video cannot be copied', async () => {
      setup();
      const livePhoto = makeLivePhoto();
      mocks.storage.copyFile.mockResolvedValueOnce().mockRejectedValueOnce(new Error('EIO'));
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([livePhoto]));

      await sut.handleFamilySync({});

      expect(getSavedManifest().files).toEqual({ [livePhoto.checksum.toString('hex')]: '2024/05/IMG_0001.HEIC' });
      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(
        SystemMetadataKey.FamilySyncState,
        expect.objectContaining({ copied: 1, failed: 1 }),
      );
    });
  });

  describe('Family library', () => {
    it('should create the Family account and library the first time', async () => {
      setup({ library: null });
      mocks.user.getAdmin.mockResolvedValue({ id: mom.id } as never);
      mocks.user.getAdminIds.mockResolvedValue([mom.id]);
      mocks.clusterGroup.create.mockResolvedValue({ id: factory.uuid() } as never);
      mocks.user.create.mockResolvedValue(familyAccount as never);
      mocks.library.create.mockResolvedValue({ id: familyLibraryId, importPaths: ['/family'] } as never);
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([]));

      await sut.handleFamilySync({});

      expect(mocks.user.create).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'family@immich.invalid', name: 'Family', password: null, isAdmin: false }),
      );
      expect(mocks.library.create).toHaveBeenCalledWith({
        ownerId: familyAccount.id,
        name: 'Family',
        importPaths: ['/family'],
        exclusionPatterns: expect.arrayContaining(['**/@eaDir/**']),
      });
      expect(mocks.resource.send).toHaveBeenCalledWith({ userIds: [mom.id], changed: ['/admin/users'] });
      expect(mocks.partner.create).not.toHaveBeenCalled();
      expect(mocks.systemMetadata.set).toHaveBeenCalledWith(SystemMetadataKey.FamilyLibrary, {
        userId: familyAccount.id,
        libraryId: familyLibraryId,
      });
    });

    it('should add a copied photo to the library without processing it again', async () => {
      setup();
      const asset = makeAsset();
      mocks.crypto.randomUUID.mockReturnValue('photo-copy-id');
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([asset]));

      await sut.handleFamilySync({});

      expect(imported()).toEqual([
        {
          sourceId: asset.id,
          id: 'photo-copy-id',
          ownerId: familyAccount.id,
          libraryId: familyLibraryId,
          originalPath: '/family/2024/05/IMG_0001.JPG',
          fileModifiedAt: copiedAt,
          checksum: expect.any(Buffer),
          checksumAlgorithm: ChecksumAlgorithm.sha1Path,
          visibility: AssetVisibility.Timeline,
          livePhotoVideoId: null,
          files: [],
        },
      ]);
      expect(mocks.crypto.hashSha1).toHaveBeenCalledWith('path:/family/2024/05/IMG_0001.JPG');
      expect(mocks.job.queue).not.toHaveBeenCalled();
      expect(mocks.job.queueAll).not.toHaveBeenCalled();
    });

    it('should reuse the thumbnails Immich already made', async () => {
      setup();
      const asset = makeAsset();
      const target = { id: 'photo-copy-id', ownerId: familyAccount.id };
      const thumbnail = StorageCore.getImagePath(target, {
        fileType: AssetFileType.Thumbnail,
        format: ImageFormat.Webp,
        isEdited: false,
      });
      const preview = StorageCore.getImagePath(target, {
        fileType: AssetFileType.Preview,
        format: ImageFormat.Jpeg,
        isEdited: false,
      });
      mocks.crypto.randomUUID.mockReturnValue('photo-copy-id');
      mocks.assetJob.getFilesForFamilyLibrary.mockResolvedValue([
        {
          type: AssetFileType.Thumbnail,
          path: '/data/thumbs/mom/source_thumbnail.webp',
          isProgressive: false,
          isTransparent: false,
        },
        {
          type: AssetFileType.Preview,
          path: '/data/thumbs/mom/source_preview.jpeg',
          isProgressive: true,
          isTransparent: false,
        },
      ]);
      mocks.storage.link.mockResolvedValueOnce().mockRejectedValueOnce(new Error('EXDEV'));
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([asset]));

      await sut.handleFamilySync({});

      expect(mocks.storage.link).toHaveBeenCalledWith('/data/thumbs/mom/source_thumbnail.webp', thumbnail);
      expect(mocks.storage.copyFile).toHaveBeenCalledWith('/data/thumbs/mom/source_preview.jpeg', preview);
      expect(imported()[0].files).toEqual([
        { type: AssetFileType.Thumbnail, path: thumbnail, isProgressive: false, isTransparent: false },
        { type: AssetFileType.Preview, path: preview, isProgressive: true, isTransparent: false },
      ]);
    });

    it('should add a live photo and its video as a pair', async () => {
      setup();
      const livePhoto = makeLivePhoto();
      mocks.crypto.randomUUID.mockReturnValueOnce('video-copy-id').mockReturnValueOnce('photo-copy-id');
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([livePhoto]));

      await sut.handleFamilySync({});

      expect(imported()).toEqual([
        expect.objectContaining({
          sourceId: livePhoto.motionId,
          id: 'video-copy-id',
          originalPath: '/family/2024/05/IMG_0001.MOV',
          visibility: AssetVisibility.Hidden,
          livePhotoVideoId: null,
        }),
        expect.objectContaining({
          sourceId: livePhoto.id,
          id: 'photo-copy-id',
          originalPath: '/family/2024/05/IMG_0001.HEIC',
          visibility: AssetVisibility.Timeline,
          livePhotoVideoId: 'video-copy-id',
        }),
      ]);
    });

    it('should not add a photo that is already in the library', async () => {
      setup();
      mocks.assetJob.getForFamilyLibrary.mockResolvedValue([
        { id: factory.uuid(), originalPath: '/family/2024/05/IMG_0001.JPG', livePhotoVideoId: null },
      ]);
      mocks.storage.checkFileExists.mockResolvedValue(true);
      const asset = makeAsset();
      mocks.storage.readJsonFile.mockResolvedValue({
        files: { [asset.checksum.toString('hex')]: '2024/05/IMG_0001.JPG' },
      });
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([asset]));

      await sut.handleFamilySync({});

      expect(mocks.asset.cloneIntoLibrary).not.toHaveBeenCalled();
    });

    it('should not add a photo again after it was deleted from the family folder', async () => {
      setup();
      const asset = makeAsset();
      mocks.storage.checkFileExists.mockImplementation((path: string) =>
        Promise.resolve(path !== '/family/2024/05/IMG_0001.JPG'),
      );
      mocks.storage.readJsonFile.mockResolvedValue({
        files: { [asset.checksum.toString('hex')]: '2024/05/IMG_0001.JPG' },
      });
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([asset]));

      await sut.handleFamilySync({});

      expect(mocks.storage.copyFile).not.toHaveBeenCalled();
      expect(mocks.asset.cloneIntoLibrary).not.toHaveBeenCalled();
      expect(mocks.logger.warn).not.toHaveBeenCalled();
    });

    it('should add photos that an earlier sync copied', async () => {
      setup();
      const asset = makeAsset();
      mocks.storage.checkFileExists.mockResolvedValue(true);
      mocks.storage.readJsonFile.mockResolvedValue({
        files: { [asset.checksum.toString('hex')]: '2024/05/IMG_0001.JPG' },
      });
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([asset]));

      await sut.handleFamilySync({});

      expect(mocks.storage.copyFile).not.toHaveBeenCalled();
      expect(imported()).toEqual([expect.objectContaining({ originalPath: '/family/2024/05/IMG_0001.JPG' })]);
    });

    it('should link the video to a photo that is already in the library', async () => {
      setup();
      const livePhoto = makeLivePhoto();
      const photoCopyId = factory.uuid();
      mocks.assetJob.getForFamilyLibrary.mockResolvedValue([
        { id: photoCopyId, originalPath: '/family/2024/05/IMG_0001.HEIC', livePhotoVideoId: null },
      ]);
      mocks.storage.checkFileExists.mockResolvedValue(true);
      mocks.storage.readJsonFile.mockResolvedValue({
        files: { [livePhoto.checksum.toString('hex')]: '2024/05/IMG_0001.HEIC' },
      });
      mocks.crypto.randomUUID.mockReturnValue('video-copy-id');
      mocks.asset.update.mockResolvedValue({} as never);
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([livePhoto]));

      await sut.handleFamilySync({});

      expect(imported()).toEqual([
        expect.objectContaining({ id: 'video-copy-id', visibility: AssetVisibility.Hidden }),
      ]);
      expect(mocks.asset.update).toHaveBeenCalledWith({ id: photoCopyId, livePhotoVideoId: 'video-copy-id' });
    });

    it('should add only one of two identical photos', async () => {
      setup();
      const first = makeAsset();
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([first, makeAsset({ ownerId: dad.id })]));

      await sut.handleFamilySync({});

      expect(imported()).toEqual([expect.objectContaining({ sourceId: first.id })]);
    });

    it('should not add photos that could not be copied', async () => {
      setup();
      mocks.storage.copyFile.mockRejectedValue(new Error('EACCES'));
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([makeAsset()]));

      await sut.handleFamilySync({});

      expect(mocks.asset.cloneIntoLibrary).not.toHaveBeenCalled();
    });

    it('should remove the linked thumbnails when a photo cannot be added', async () => {
      setup();
      mocks.crypto.randomUUID.mockReturnValue('photo-copy-id');
      mocks.assetJob.getFilesForFamilyLibrary.mockResolvedValue([
        {
          type: AssetFileType.Thumbnail,
          path: '/data/thumbs/mom/source_thumbnail.webp',
          isProgressive: false,
          isTransparent: false,
        },
      ]);
      mocks.asset.cloneIntoLibrary.mockRejectedValue(new Error('duplicate key'));
      mocks.storage.unlink.mockResolvedValue();
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([makeAsset()]));

      await expect(sut.handleFamilySync({})).resolves.toBe(JobStatus.Success);

      expect(mocks.storage.unlink).toHaveBeenCalledWith(
        StorageCore.getImagePath(
          { id: 'photo-copy-id', ownerId: familyAccount.id },
          { fileType: AssetFileType.Thumbnail, format: ImageFormat.Webp, isEdited: false },
        ),
      );
    });

    it('should move the library when the family folder changes', async () => {
      setup();
      mocks.library.get.mockResolvedValue({ id: familyLibraryId, importPaths: ['/old-family'] } as never);
      mocks.library.update.mockResolvedValue({} as never);
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([]));

      await sut.handleFamilySync({});

      expect(mocks.library.update).toHaveBeenCalledWith(familyLibraryId, { importPaths: ['/family'] });
    });

    it('should remove the photos of the previous family folder from the library', async () => {
      setup();
      mocks.library.get.mockResolvedValue({ id: familyLibraryId, importPaths: ['/old-family'] } as never);
      mocks.library.update.mockResolvedValue({} as never);
      mocks.assetJob.getForFamilyLibrary.mockResolvedValue([
        { id: 'old-still', originalPath: '/old-family/2024/05/IMG_0001.HEIC', livePhotoVideoId: 'old-motion' },
        { id: 'old-motion', originalPath: '/old-family/2024/05/IMG_0001.MOV', livePhotoVideoId: null },
        { id: 'kept', originalPath: '/family/2024/05/IMG_0002.JPG', livePhotoVideoId: null },
      ]);
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([]));

      await sut.handleFamilySync({});

      expect(mocks.job.queueAll).toHaveBeenCalledTimes(1);
      expect(mocks.job.queueAll).toHaveBeenCalledWith([
        { name: JobName.AssetDelete, data: { id: 'old-still', deleteOnDisk: false } },
      ]);
    });

    it('should tell open pages when the sync has finished', async () => {
      setup();
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([]));

      await sut.handleFamilySync({});

      expect(mocks.resource.send).toHaveBeenCalledWith({ userIds: [mom.id, dad.id], changed: ['/family'] });
    });

    it('should never copy photos owned by the Family account', async () => {
      setup();
      mocks.user.getList.mockResolvedValue([mom, dad, familyAccount] as never);
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([]));

      await sut.handleFamilySync({});

      expect(mocks.assetJob.streamForFamilySync).toHaveBeenCalledWith([mom.id, dad.id]);
    });

    it('should still copy files when the library cannot be set up', async () => {
      setup();
      mocks.library.get.mockRejectedValue(new Error('database unavailable'));
      mocks.assetJob.streamForFamilySync.mockReturnValue(makeStream([makeAsset()]));

      await expect(sut.handleFamilySync({})).resolves.toBe(JobStatus.Success);

      expect(mocks.storage.copyFile).toHaveBeenCalledTimes(1);
      expect(mocks.asset.cloneIntoLibrary).not.toHaveBeenCalled();
    });
  });

  describe('getStatus', () => {
    it('should report the next sync and whether the user is included', async () => {
      setup({ family: { excludedUserIds: [mom.id] }, state: { lastSyncAt: '2024-01-01T00:00:00.000Z', copied: 3 } });

      await expect(sut.getStatus(factory.auth({ user: { id: mom.id } }))).resolves.toEqual({
        enabled: true,
        intervalDays: 30,
        isIncluded: false,
        lastSyncAt: '2024-01-01T00:00:00.000Z',
        nextSyncAt: '2024-01-31T00:00:00.000Z',
        copied: 3,
        skipped: 0,
        failed: 0,
        error: null,
        accountId: familyAccount.id,
      });
    });

    it('should find the Family account before the Family library is set up', async () => {
      setup({ library: null });
      mocks.user.getByEmail.mockResolvedValue(familyAccount as never);

      await expect(sut.getStatus(factory.auth({ user: { id: mom.id } }))).resolves.toMatchObject({
        accountId: familyAccount.id,
      });
      expect(mocks.user.getByEmail).toHaveBeenCalledWith('family@immich.invalid');
    });
  });

  describe('onConfigValidate', () => {
    it('should reject a family folder inside the media location', () => {
      expect(() =>
        sut.onConfigValidate({
          newConfig: { ...defaults, family: { ...defaults.family, enabled: true, folder: '/data/family' } },
          oldConfig: defaults,
        }),
      ).toThrow('outside of the Immich media location');
    });

    it('should accept a family folder outside the media location', () => {
      expect(() =>
        sut.onConfigValidate({
          newConfig: { ...defaults, family: { ...defaults.family, enabled: true } },
          oldConfig: defaults,
        }),
      ).not.toThrow();
    });
  });

  describe('onConfigUpdate', () => {
    it('should start syncing as soon as the family folder is enabled', async () => {
      mocks.database.tryLock.mockResolvedValue(true);
      mocks.cron.create.mockReturnValue();
      mocks.cron.update.mockReturnValue();
      const enabled = { ...defaults, family: { ...defaults.family, enabled: true } };

      await sut.onConfigInit({ newConfig: defaults });
      await sut.onConfigUpdate({ oldConfig: defaults, newConfig: enabled });

      expect(mocks.cron.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'familySync', start: false }));
      expect(mocks.cron.update).toHaveBeenCalledWith({ name: 'familySync', start: true });
      expect(mocks.job.queue).toHaveBeenCalledWith({ name: JobName.FamilySync });
    });

    describe('when the family folder changes', () => {
      const enabled = { ...defaults, family: { ...defaults.family, enabled: true } };
      const moved = { ...defaults, family: { ...defaults.family, enabled: true, folder: '/new-family' } };

      beforeEach(async () => {
        mocks.database.tryLock.mockResolvedValue(true);
        mocks.cron.create.mockReturnValue();
        mocks.cron.update.mockReturnValue();
        mocks.systemMetadata.get.mockResolvedValue({ userId: familyAccount.id, libraryId: familyLibraryId });
        mocks.library.update.mockResolvedValue({} as never);
        mocks.user.getAdminIds.mockResolvedValue([mom.id]);
        await sut.onConfigInit({ newConfig: enabled });
      });

      it('should move the Family library and sync right away', async () => {
        await sut.onConfigUpdate({ oldConfig: enabled, newConfig: moved });

        expect(mocks.library.update).toHaveBeenCalledWith(familyLibraryId, { importPaths: ['/new-family'] });
        expect(mocks.resource.send).toHaveBeenCalledWith({ userIds: [mom.id], changed: ['/libraries'] });
        expect(mocks.job.queue).toHaveBeenCalledWith({ name: JobName.FamilySync, data: { force: true } });
      });

      it('should move the Family library without syncing while the family folder is off', async () => {
        const disabled = { ...moved, family: { ...moved.family, enabled: false } };

        await sut.onConfigUpdate({ oldConfig: { ...defaults, family: { ...defaults.family } }, newConfig: disabled });

        expect(mocks.library.update).toHaveBeenCalledWith(familyLibraryId, { importPaths: ['/new-family'] });
        expect(mocks.job.queue).not.toHaveBeenCalled();
      });

      it('should still sync when the Family library cannot be moved', async () => {
        mocks.library.update.mockRejectedValue(new Error('library not found'));

        await sut.onConfigUpdate({ oldConfig: enabled, newConfig: moved });

        expect(mocks.job.queue).toHaveBeenCalledWith({ name: JobName.FamilySync, data: { force: true } });
      });
    });
  });
});

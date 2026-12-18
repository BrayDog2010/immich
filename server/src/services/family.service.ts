import { Injectable } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { DateTime } from 'luxon';
import { constants } from 'node:fs';
import path from 'node:path';
import { StorageCore } from 'src/cores/storage.core.js';
import { OnEvent, OnJob } from 'src/decorators.js';
import { AuthDto } from 'src/dtos/auth.dto.js';
import { FamilyStatusResponseDto, mapFamilyStatus } from 'src/dtos/family.dto.js';
import {
  AssetFileType,
  AssetType,
  AssetVisibility,
  ChecksumAlgorithm,
  DatabaseLock,
  FamilyRenameStyle,
  ImageFormat,
  ImmichWorker,
  JobName,
  JobStatus,
  QueueName,
  SystemMetadataKey,
} from 'src/enum.js';
import type { ArgOf } from 'src/repositories/event.repository.js';
import { Resource } from 'src/resource-paths.js';
import { BaseService } from 'src/services/base.service.js';
import { compileStorageTemplate, renderStorageTemplate } from 'src/services/storage-template.service.js';
import type { FamilyLibraryState, FamilySyncState, JobOf } from 'src/types.js';
import {
  FAMILY_ACCOUNT_EMAIL,
  FAMILY_ACCOUNT_NAME,
  FAMILY_LIBRARY_EXCLUSION_PATTERNS,
  FAMILY_LIBRARY_NAME,
  FAMILY_MANIFEST_FILENAME,
  getDateFolderYear,
  getFamilyCandidateName,
  getFamilyFilename,
  getFamilyFolder,
  getFamilyRenameSuffix,
  getFamilyTemplateLocation,
  isDateFolderPath,
  isFamilySyncDue,
  isSameOrInside,
  toComparableName,
  type FamilyFilename,
} from 'src/utils/family.js';
import { handlePromiseError } from 'src/utils/misc.js';

const FAMILY_SYNC_CRON = 'familySync';
const MANIFEST_SAVE_INTERVAL = 100;

type FamilyManifest = Map<string, string>;

type FamilyFile = {
  checksum: Buffer;
  originalPath: string;
  originalFileName: string | null;
  fileModifiedAt: Date;
};

type FamilyAsset = FamilyFile & {
  id: string;
  ownerId: string;
  type: AssetType;
  fileCreatedAt: Date;
  localDateTime: Date;
  make: string | null;
  model: string | null;
  lensModel: string | null;
  motionId: string | null;
  motionChecksum: Buffer | null;
  motionOriginalPath: string | null;
  motionOriginalFileName: string | null;
  motionFileModifiedAt: Date | null;
};

type FamilyCopyItem = {
  file: FamilyFile;
  extension: string;
};

type FamilyTemplate = ReturnType<typeof compileStorageTemplate>;

type FamilyTemplateAsset = {
  id: string;
  ownerId: string;
  type: AssetType;
  originalPath: string;
  fileCreatedAt: Date;
  make: string | null;
  model: string | null;
  lensModel: string | null;
};

type FamilyLibraryFile = {
  id: string;
  originalPath: string;
  checksumAlgorithm: ChecksumAlgorithm;
  files: { path: string; type: AssetFileType; isEdited: boolean }[];
};

type FamilyTemplateMoveAsset = FamilyTemplateAsset &
  FamilyLibraryFile & {
    originalFileName: string;
    localDateTime: Date;
    motionId: string | null;
    motionOriginalPath: string | null;
    motionChecksumAlgorithm: ChecksumAlgorithm | null;
  };

type FamilyCopyLocation = {
  folder: string;
  base: string;
};

type FamilyCopyGroup = {
  folder: string;
  base: string;
  takenAt: Date;
  items: FamilyCopyItem[];
};

type FamilySyncCounts = Required<Pick<FamilySyncState, 'copied' | 'skipped' | 'failed'>>;

type FamilyLibraryAsset = {
  id: string;
  livePhotoVideoId: string | null;
};

type FamilyLibraryContext = FamilyLibraryState & {
  assets: Map<string, FamilyLibraryAsset>;
  handledChecksums: Set<string>;
  imported: number;
};

type FamilyLibraryImport = {
  sourceId: string;
  originalPath: string;
  visibility: AssetVisibility;
  livePhotoVideoId: string | null;
};

type FamilySyncContext = {
  root: string;
  renameStyle: FamilyRenameStyle;
  template: FamilyTemplate | null;
  manifest: FamilyManifest;
  takenNames: Map<string, Set<string>>;
  counts: FamilySyncCounts;
  library: FamilyLibraryContext | null;
};

const toManifestKey = (checksum: Buffer) => checksum.toString('hex');

const getSourceFilename = (file: FamilyFile) => file.originalFileName || path.basename(file.originalPath);

const getMotionFile = (asset: FamilyAsset): FamilyFile | null => {
  if (!asset.motionChecksum || !asset.motionOriginalPath || StorageCore.isAndroidMotionPath(asset.motionOriginalPath)) {
    return null;
  }

  return {
    checksum: asset.motionChecksum,
    originalPath: asset.motionOriginalPath,
    originalFileName: asset.motionOriginalFileName,
    fileModifiedAt: asset.motionFileModifiedAt ?? asset.fileModifiedAt,
  };
};

@Injectable()
export class FamilyService extends BaseService {
  private isScheduler = false;

  @OnEvent({ name: 'ConfigInit', workers: [ImmichWorker.Microservices] })
  async onConfigInit({ newConfig: { family } }: ArgOf<'ConfigInit'>) {
    this.isScheduler = await this.databaseRepository.tryLock(DatabaseLock.FamilySync);
    if (!this.isScheduler) {
      return;
    }

    this.cronRepository.create({
      name: FAMILY_SYNC_CRON,
      expression: CronExpression.EVERY_HOUR,
      onTick: () => handlePromiseError(this.jobRepository.queue({ name: JobName.FamilySync }), this.logger),
      start: family.enabled,
    });
  }

  @OnEvent({ name: 'ConfigUpdate', server: true })
  async onConfigUpdate({ oldConfig, newConfig }: ArgOf<'ConfigUpdate'>) {
    if (!this.isScheduler) {
      return;
    }

    this.cronRepository.update({ name: FAMILY_SYNC_CRON, start: newConfig.family.enabled });

    const isFolderChanged = newConfig.family.folder !== oldConfig.family.folder;
    if (isFolderChanged) {
      await this.moveFamilyLibrary(newConfig.family.folder);
    }

    if (!newConfig.family.enabled) {
      return;
    }

    if (isFolderChanged) {
      await this.jobRepository.queue({ name: JobName.FamilySync, data: { force: true } });
    } else if (!oldConfig.family.enabled) {
      await this.jobRepository.queue({ name: JobName.FamilySync });
    }
  }

  @OnEvent({ name: 'ConfigValidate' })
  onConfigValidate({ newConfig: { family } }: ArgOf<'ConfigValidate'>) {
    if (!family.enabled) {
      return;
    }

    const mediaLocation = StorageCore.getMediaLocation();
    if (isSameOrInside(mediaLocation, family.folder) || isSameOrInside(family.folder, mediaLocation)) {
      throw new Error(`The family folder must be outside of the Immich media location (${mediaLocation})`);
    }
  }

  async getStatus(auth: AuthDto): Promise<FamilyStatusResponseDto> {
    const { family } = await this.getConfig({ withCache: false });
    const [state, library] = await Promise.all([
      this.systemMetadataRepository.get(SystemMetadataKey.FamilySyncState),
      this.systemMetadataRepository.get(SystemMetadataKey.FamilyLibrary),
    ]);
    const account = library ? undefined : await this.userRepository.getByEmail(FAMILY_ACCOUNT_EMAIL);
    const accountId = library?.userId ?? account?.id ?? null;
    return mapFamilyStatus({
      config: family,
      state,
      accountId,
      libraryId: library?.libraryId ?? null,
      userId: auth.user.id,
    });
  }

  @OnJob({ name: JobName.FamilySync, queue: QueueName.BackgroundTask })
  async handleFamilySync(job?: JobOf<JobName.FamilySync>): Promise<JobStatus> {
    const { family, storageTemplate } = await this.getConfig({ withCache: false });
    if (!family.enabled) {
      return JobStatus.Skipped;
    }

    const state = await this.systemMetadataRepository.get(SystemMetadataKey.FamilySyncState);
    if (!job?.force && !isFamilySyncDue(state?.lastSyncAt, family.intervalDays)) {
      return JobStatus.Skipped;
    }

    const startedAt = new Date().toISOString();
    const root = family.folder;

    if (!(await this.storageRepository.checkFileExists(root, constants.W_OK))) {
      return this.failSync(
        state,
        `The family folder ${root} does not exist or is not writable. When running in Docker, mount a folder from the host at ${root} in the immich-server container.`,
      );
    }

    let manifest: FamilyManifest;
    try {
      manifest = await this.readManifest(root);
    } catch (error) {
      return this.failSync(
        state,
        `Unable to read ${path.posix.join(root, FAMILY_MANIFEST_FILENAME)}. Fix or delete the file to sync again: ${error}`,
      );
    }

    const users = await this.userRepository.getList();
    const members = users.filter(({ email }) => email !== FAMILY_ACCOUNT_EMAIL).map(({ id }) => id);
    const library = await this.ensureFamilyLibrary(root);
    const syncedUserIds = new Set(family.syncedUserIds);
    const userIds = members.filter((id) => id !== library?.userId && syncedUserIds.has(id));

    this.logger.log(`Syncing the photos of ${userIds.length} user(s) to the family folder ${root}`);
    const context: FamilySyncContext = {
      root,
      renameStyle: family.renameStyle,
      template: family.useStorageTemplate ? compileStorageTemplate(storageTemplate.template) : null,
      manifest,
      takenNames: new Map(),
      counts: { copied: 0, skipped: 0, failed: 0 },
      library,
    };
    const counts = await this.copyAssets(context, userIds);

    const moved = await this.moveIntoTemplate(context);
    if (moved > 0) {
      await this.writeManifest(root, manifest);
      this.logger.log(`Moved ${moved} file(s) in the family folder to match the storage template`);
    }

    await this.systemMetadataRepository.set(SystemMetadataKey.FamilySyncState, { lastSyncAt: startedAt, ...counts });
    await this.sendStatusChanged();
    this.logger.log(
      `Finished the family folder sync: ${counts.copied} copied, ${counts.skipped} already copied, ${counts.failed} failed, ${library?.imported ?? 0} added to the Family library`,
    );

    return JobStatus.Success;
  }

  private async failSync(state: FamilySyncState | null, error: string) {
    this.logger.warn(error);
    await this.systemMetadataRepository.set(SystemMetadataKey.FamilySyncState, { ...state, error });
    await this.sendStatusChanged();
    return JobStatus.Failed;
  }

  private async sendStatusChanged() {
    const users = await this.userRepository.getList();
    this.resourceRepository.send({ userIds: users.map(({ id }) => id), changed: [Resource.family()] });
  }

  private async moveFamilyLibrary(folder: string) {
    const state = await this.systemMetadataRepository.get(SystemMetadataKey.FamilyLibrary);
    if (!state) {
      return;
    }

    try {
      await this.libraryRepository.update(state.libraryId, { importPaths: [folder] });
      this.resourceRepository.send({
        userIds: await this.userRepository.getAdminIds(),
        changed: [Resource.libraries()],
      });
    } catch (error) {
      this.logger.warn(`Unable to move the Family library to ${folder}: ${error}`);
    }
  }

  private async ensureFamilyLibrary(root: string): Promise<FamilyLibraryContext | null> {
    try {
      const state = await this.systemMetadataRepository.get(SystemMetadataKey.FamilyLibrary);
      const account =
        (state?.userId ? await this.userRepository.get(state.userId, {}) : undefined) ??
        (await this.userRepository.getByEmail(FAMILY_ACCOUNT_EMAIL)) ??
        (await this.createFamilyAccount());
      await this.shareFamilyPeople(account);

      const library = await this.getOrCreateFamilyLibrary(
        state?.userId === account.id ? state : null,
        account.id,
        root,
      );
      if (state?.userId !== account.id || state.libraryId !== library.id) {
        await this.systemMetadataRepository.set(SystemMetadataKey.FamilyLibrary, {
          userId: account.id,
          libraryId: library.id,
        });
        await this.sendStatusChanged();
      }

      const libraryAssets = await this.assetJobRepository.getForFamilyLibrary(library.id);
      const assets = libraryAssets.filter(({ originalPath }) => isSameOrInside(root, originalPath));
      await this.removeFromFamilyLibrary(libraryAssets.filter((asset) => !assets.includes(asset)));
      return {
        userId: account.id,
        libraryId: library.id,
        assets: new Map(assets.map(({ originalPath, ...asset }) => [originalPath, asset])),
        handledChecksums: new Set(),
        imported: 0,
      };
    } catch (error) {
      this.logger.warn(`Unable to set up the Family library, copying files only: ${error}`);
      return null;
    }
  }

  private async removeFromFamilyLibrary(assets: FamilyLibraryAsset[]) {
    const motionIds = new Set(assets.map(({ livePhotoVideoId }) => livePhotoVideoId));
    const ids = assets.filter(({ id }) => !motionIds.has(id)).map(({ id }) => id);
    if (ids.length === 0) {
      return;
    }

    this.logger.log(`Removing ${ids.length} photo(s) of the previous family folder from the Family library`);
    await this.jobRepository.queueAll(
      ids.map((id) => ({ name: JobName.AssetDelete, data: { id, deleteOnDisk: false } })),
    );
  }

  private async getOrCreateFamilyLibrary(state: FamilyLibraryState | null, ownerId: string, root: string) {
    const existing = state ? await this.libraryRepository.get(state.libraryId) : undefined;
    if (existing) {
      if (existing.importPaths.length !== 1 || existing.importPaths[0] !== root) {
        await this.libraryRepository.update(existing.id, { importPaths: [root] });
        this.resourceRepository.send({
          userIds: await this.userRepository.getAdminIds(),
          changed: [Resource.libraries()],
        });
      }
      return existing;
    }

    const library = await this.libraryRepository.create({
      ownerId,
      name: FAMILY_LIBRARY_NAME,
      importPaths: [root],
      exclusionPatterns: FAMILY_LIBRARY_EXCLUSION_PATTERNS,
    });
    this.resourceRepository.send({ userIds: await this.userRepository.getAdminIds(), changed: [Resource.libraries()] });
    return library;
  }

  private async shareFamilyPeople(account: { id: string; clusterGroupId: string }) {
    try {
      const admin = await this.userRepository.getAdmin();
      if (admin && admin.clusterGroupId !== account.clusterGroupId && (await this.isAloneInFaceGroup(account))) {
        await this.personRepository.reassignCluster({ userId: account.id, newClusterId: admin.clusterGroupId });
        await this.userRepository.update(account.id, { clusterGroupId: admin.clusterGroupId });
        await this.jobRepository.queue({ name: JobName.FacialRecognitionQueueAll, data: { force: false } });
        this.logger.log('The Family account now shares face recognition with the admin');
      }

      const people = await this.personRepository.copyToUsers(account.id, await this.userRepository.getAdminIds());
      if (people.length > 0) {
        await this.jobRepository.queueAll(
          people.map((person) => ({ name: JobName.PersonGenerateThumbnail, data: person }) as const),
        );
        this.logger.log(`Added ${people.length} people from family photos for admins`);
      }
    } catch (error) {
      this.logger.warn(`Unable to share the people in family photos with admins: ${error}`);
    }
  }

  private async isAloneInFaceGroup({ id, clusterGroupId }: { id: string; clusterGroupId: string }) {
    const hasOtherMembers = await this.clusterGroupRepository.hasOtherMembers({ clusterGroupId, userId: id });
    return !hasOtherMembers;
  }

  private async createFamilyAccount() {
    const account = await this.createUser({
      email: FAMILY_ACCOUNT_EMAIL,
      name: FAMILY_ACCOUNT_NAME,
      password: null,
      shouldChangePassword: false,
      isAdmin: false,
    });
    this.resourceRepository.send({
      userIds: await this.userRepository.getAdminIds(),
      changed: [Resource.adminUsers()],
    });
    return account;
  }

  private async copyAssets(context: FamilySyncContext, userIds: string[]) {
    const { root, manifest } = context;
    if (userIds.length === 0) {
      return context.counts;
    }

    let savedAt = 0;
    for await (const asset of this.assetJobRepository.streamForFamilySync(userIds)) {
      const groups = await this.getCopyGroups(asset, context);
      if (groups.length === 0) {
        context.counts.skipped++;
      }

      try {
        for (const group of groups) {
          await this.copyGroup(group, context);
        }
      } catch (error) {
        context.counts.failed++;
        this.logger.warn(`Unable to copy ${asset.originalPath} to the family folder: ${error}`);
      }

      await this.importIntoLibrary(asset, context);

      if (context.counts.copied - savedAt < MANIFEST_SAVE_INTERVAL) {
        continue;
      }

      savedAt = context.counts.copied;
      await this.writeManifest(root, manifest);
    }

    await this.writeManifest(root, manifest);
    return context.counts;
  }

  private async importIntoLibrary(asset: FamilyAsset, { root, manifest, library }: FamilySyncContext) {
    const stillKey = toManifestKey(asset.checksum);
    const copiedStill = manifest.get(stillKey);
    if (!library || !copiedStill || library.handledChecksums.has(stillKey)) {
      return;
    }
    library.handledChecksums.add(stillKey);

    try {
      const motion = getMotionFile(asset);
      const copiedMotion = motion ? manifest.get(toManifestKey(motion.checksum)) : undefined;
      const motionId =
        asset.motionId && copiedMotion
          ? await this.findOrImportIntoLibrary(library, {
              sourceId: asset.motionId,
              originalPath: path.posix.join(root, copiedMotion),
              visibility: AssetVisibility.Hidden,
              livePhotoVideoId: null,
            })
          : null;

      const stillPath = path.posix.join(root, copiedStill);
      const existing = library.assets.get(stillPath);
      if (!existing) {
        await this.findOrImportIntoLibrary(library, {
          sourceId: asset.id,
          originalPath: stillPath,
          visibility: AssetVisibility.Timeline,
          livePhotoVideoId: motionId,
        });
      } else if (motionId && existing.livePhotoVideoId !== motionId) {
        await this.assetRepository.update({ id: existing.id, livePhotoVideoId: motionId });
        existing.livePhotoVideoId = motionId;
      }
    } catch (error) {
      this.logger.warn(`Unable to add ${asset.originalPath} to the Family library: ${error}`);
    }
  }

  private async findOrImportIntoLibrary(library: FamilyLibraryContext, item: FamilyLibraryImport) {
    const existing = library.assets.get(item.originalPath);
    if (existing) {
      return existing.id;
    }

    if (!(await this.storageRepository.checkFileExists(item.originalPath))) {
      return null;
    }

    const id = this.cryptoRepository.randomUUID();
    const { mtime } = await this.storageRepository.stat(item.originalPath);
    const files = await this.linkProcessedFiles(item.sourceId, { id, ownerId: library.userId });

    try {
      await this.assetRepository.cloneIntoLibrary({
        sourceId: item.sourceId,
        id,
        ownerId: library.userId,
        libraryId: library.libraryId,
        originalPath: item.originalPath,
        fileModifiedAt: mtime,
        checksum: this.cryptoRepository.hashSha1(`path:${item.originalPath}`),
        checksumAlgorithm: ChecksumAlgorithm.sha1Path,
        visibility: item.visibility,
        livePhotoVideoId: item.livePhotoVideoId,
        files,
      });
    } catch (error) {
      await Promise.all(files.map(({ path }) => this.storageRepository.unlink(path).catch(() => {})));
      throw error;
    }

    library.assets.set(item.originalPath, { id, livePhotoVideoId: item.livePhotoVideoId });
    library.imported++;
    return id;
  }

  private async linkProcessedFiles(sourceId: string, target: { id: string; ownerId: string }) {
    const files = await this.assetJobRepository.getFilesForFamilyLibrary(sourceId);
    const linked = [];
    for (const file of files) {
      const destination =
        file.type === AssetFileType.EncodedVideo
          ? StorageCore.getEncodedVideoPath(target)
          : StorageCore.getImagePath(target, {
              fileType: file.type,
              format: path.extname(file.path).slice(1) as ImageFormat,
              isEdited: false,
            });

      this.storageRepository.mkdirSync(path.dirname(destination));
      await this.storageRepository
        .link(file.path, destination)
        .catch(() => this.storageRepository.copyFile(file.path, destination));
      linked.push({ ...file, path: destination });
    }

    return linked;
  }

  private async getCopyGroups(
    asset: FamilyAsset,
    { manifest, template }: FamilySyncContext,
  ): Promise<FamilyCopyGroup[]> {
    const motion = getMotionFile(asset);
    const motionItem =
      motion && !manifest.has(toManifestKey(motion.checksum))
        ? { file: motion, extension: getFamilyFilename(getSourceFilename(motion), asset.id).extension }
        : null;

    const copiedStill = manifest.get(toManifestKey(asset.checksum));
    if (copiedStill) {
      if (!motionItem) {
        return [];
      }

      const folder = path.posix.dirname(copiedStill);
      const base = path.posix.basename(copiedStill, path.posix.extname(copiedStill));
      return [{ folder, base, takenAt: asset.localDateTime, items: [motionItem] }];
    }

    const filename = getFamilyFilename(getSourceFilename(asset), asset.id);
    const { extension } = filename;
    const { folder, base } = await this.getCopyLocation(asset, filename, template);
    const stillItem = { file: asset, extension };
    const takenAt = asset.localDateTime;

    if (!motionItem) {
      return [{ folder, base, takenAt, items: [stillItem] }];
    }

    if (toComparableName(motionItem.extension) === toComparableName(extension)) {
      return [
        { folder, base, takenAt, items: [stillItem] },
        { folder, base, takenAt, items: [motionItem] },
      ];
    }

    return [{ folder, base, takenAt, items: [stillItem, motionItem] }];
  }

  private async getCopyLocation(
    asset: FamilyAsset,
    filename: FamilyFilename,
    template: FamilyTemplate | null,
  ): Promise<FamilyCopyLocation> {
    const location = template ? await this.getTemplateLocation(asset, filename, template) : null;
    return location ?? { folder: getFamilyFolder(asset.localDateTime), base: filename.base };
  }

  private async getTemplateLocation(
    asset: FamilyTemplateAsset,
    { base, extension }: FamilyFilename,
    template: FamilyTemplate,
  ): Promise<FamilyCopyLocation | null> {
    try {
      const [album] = template.needsAlbum ? await this.albumRepository.getByAssetId(asset.ownerId, asset.id) : [];
      const [albumMetadata] =
        album && template.needsAlbumMetadata ? await this.albumRepository.getMetadataForIds([album.id]) : [];
      const rendered = renderStorageTemplate(template.compiled, {
        asset,
        filename: base,
        extension: extension.slice(1).toLowerCase(),
        albumName: album?.albumName || null,
        albumStartDate: albumMetadata?.startDate ?? null,
        albumEndDate: albumMetadata?.endDate ?? null,
        make: asset.make,
        model: asset.model,
        lensModel: asset.lensModel,
      });
      return getFamilyTemplateLocation(rendered);
    } catch (error) {
      this.logger.warn(`Unable to use the storage template for ${asset.originalPath}: ${error}`);
      return null;
    }
  }

  private async moveIntoTemplate(context: FamilySyncContext) {
    const { root, template, library, manifest } = context;
    if (!template || !library) {
      return 0;
    }

    const manifestKeys = new Map([...manifest].map(([key, relativePath]) => [relativePath, key]));
    const previousFolders = new Set<string>();
    let moved = 0;
    for await (const asset of this.assetJobRepository.streamForFamilyTemplateMove(library.libraryId)) {
      const folder = path.posix.dirname(path.posix.relative(root, asset.originalPath));
      const takenYear = DateTime.fromJSDate(asset.fileCreatedAt).toFormat('yyyy');
      if (
        !isSameOrInside(root, asset.originalPath) ||
        !isDateFolderPath(folder) ||
        getDateFolderYear(folder) !== takenYear
      ) {
        continue;
      }

      try {
        const count = await this.moveAssetIntoTemplate(asset, folder, template, context, manifestKeys);
        if (count > 0) {
          moved += count;
          previousFolders.add(path.posix.dirname(asset.originalPath));
        }
      } catch (error) {
        this.logger.warn(`Unable to move ${asset.originalPath} to match the storage template: ${error}`);
      }
    }

    await this.removeEmptyFolders(root, previousFolders);
    return moved;
  }

  private async moveAssetIntoTemplate(
    asset: FamilyTemplateMoveAsset,
    folder: string,
    template: FamilyTemplate,
    context: FamilySyncContext,
    manifestKeys: Map<string, string>,
  ) {
    const filename = getFamilyFilename(asset.originalFileName || path.posix.basename(asset.originalPath), asset.id);
    const location = await this.getTemplateLocation(asset, filename, template);
    if (!location) {
      return 0;
    }

    const currentBase = path.posix.basename(asset.originalPath, path.posix.extname(asset.originalPath));
    if (
      toComparableName(location.folder) === toComparableName(folder) &&
      toComparableName(currentBase).startsWith(toComparableName(location.base))
    ) {
      return 0;
    }

    const files: FamilyLibraryFile[] = [asset];
    if (
      asset.motionId &&
      asset.motionOriginalPath &&
      asset.motionChecksumAlgorithm &&
      isSameOrInside(context.root, asset.motionOriginalPath)
    ) {
      files.push({
        id: asset.motionId,
        originalPath: asset.motionOriginalPath,
        checksumAlgorithm: asset.motionChecksumAlgorithm,
        files: [],
      });
    }

    const directory = path.posix.join(context.root, location.folder);
    const names = await this.reserveNames(
      directory,
      location.base,
      asset.localDateTime,
      files.map(({ originalPath }) => path.posix.extname(originalPath)),
      context,
    );

    this.storageRepository.mkdirSync(directory);
    for (const [index, file] of files.entries()) {
      await this.moveLibraryFile(file, path.posix.join(directory, names[index]), context, manifestKeys);
    }

    return files.length;
  }

  private async moveLibraryFile(
    file: FamilyLibraryFile,
    destination: string,
    { root, manifest, takenNames }: FamilySyncContext,
    manifestKeys: Map<string, string>,
  ) {
    const source = file.originalPath;
    await this.storageRepository.rename(source, destination);
    try {
      await this.assetRepository.update({
        id: file.id,
        originalPath: destination,
        ...(file.checksumAlgorithm === ChecksumAlgorithm.sha1Path && {
          checksum: this.cryptoRepository.hashSha1(`path:${destination}`),
        }),
      });
    } catch (error) {
      await this.storageRepository.rename(destination, source);
      throw error;
    }

    takenNames.get(path.posix.dirname(source))?.delete(toComparableName(path.posix.basename(source)));

    const previousRelativePath = path.posix.relative(root, source);
    const manifestKey = manifestKeys.get(previousRelativePath);
    if (manifestKey) {
      const relativePath = path.posix.relative(root, destination);
      manifest.set(manifestKey, relativePath);
      manifestKeys.delete(previousRelativePath);
      manifestKeys.set(relativePath, manifestKey);
    }

    for (const sidecar of file.files) {
      if (sidecar.type !== AssetFileType.Sidecar || sidecar.isEdited) {
        continue;
      }

      const sidecarDestination = sidecar.path.startsWith(source)
        ? destination + sidecar.path.slice(source.length)
        : path.posix.join(
            path.posix.dirname(destination),
            path.posix.basename(destination, path.posix.extname(destination)) + path.posix.extname(sidecar.path),
          );
      try {
        await this.storageRepository.rename(sidecar.path, sidecarDestination);
        await this.assetRepository.upsertFile({
          assetId: file.id,
          type: AssetFileType.Sidecar,
          path: sidecarDestination,
          isEdited: false,
        });
      } catch (error) {
        this.logger.warn(`Unable to move the sidecar ${sidecar.path}: ${error}`);
      }
    }
  }

  private async removeEmptyFolders(root: string, folders: Set<string>) {
    const deepestFirst = [...folders].toSorted((a, b) => b.length - a.length);
    for (const folder of deepestFirst) {
      let current = folder;
      while (current !== root && isSameOrInside(root, current)) {
        const entries = await this.storageRepository.readdir(current).catch((): string[] | null => null);
        if (!entries || entries.length > 0) {
          break;
        }

        await this.storageRepository.removeEmptyDirs(current, true);
        current = path.posix.dirname(current);
      }
    }
  }

  private async reserveNames(
    directory: string,
    base: string,
    takenAt: Date,
    extensions: string[],
    context: FamilySyncContext,
  ) {
    const taken = await this.getTakenNames(directory, context.takenNames);
    const getNames = (attempt: number) => {
      const suffix = getFamilyRenameSuffix(context.renameStyle, takenAt, attempt);
      return extensions.map((extension) => getFamilyCandidateName({ base, extension }, suffix));
    };

    let attempt = 0;
    let names = getNames(attempt);
    while (names.some((name) => taken.has(toComparableName(name)))) {
      attempt++;
      names = getNames(attempt);
    }
    for (const name of names) {
      taken.add(toComparableName(name));
    }

    return names;
  }

  private async copyGroup({ folder, base, takenAt, items }: FamilyCopyGroup, context: FamilySyncContext) {
    const directory = path.posix.join(context.root, folder);
    const names = await this.reserveNames(
      directory,
      base,
      takenAt,
      items.map(({ extension }) => extension),
      context,
    );

    this.storageRepository.mkdirSync(directory);
    for (const [index, { file }] of items.entries()) {
      await this.copyFile(file, path.posix.join(directory, names[index]));
      context.manifest.set(toManifestKey(file.checksum), path.posix.join(folder, names[index]));
      context.counts.copied++;
    }
  }

  private async copyFile(file: FamilyFile, destination: string) {
    const partial = path.posix.join(path.posix.dirname(destination), `.${path.posix.basename(destination)}.partial`);

    await this.storageRepository.copyFile(file.originalPath, partial);
    await this.storageRepository.rename(partial, destination);
    await this.storageRepository
      .utimes(destination, file.fileModifiedAt, file.fileModifiedAt)
      .catch((error) => this.logger.debug(`Unable to set the modification time of ${destination}: ${error}`));
  }

  private async getTakenNames(directory: string, takenNames: Map<string, Set<string>>) {
    let taken = takenNames.get(directory);
    if (!taken) {
      const entries = await this.storageRepository.readdir(directory).catch((): string[] => []);
      taken = new Set(entries.map((entry) => toComparableName(entry)));
      takenNames.set(directory, taken);
    }

    return taken;
  }

  private async readManifest(root: string): Promise<FamilyManifest> {
    const manifestPath = path.posix.join(root, FAMILY_MANIFEST_FILENAME);
    if (!(await this.storageRepository.checkFileExists(manifestPath))) {
      return new Map();
    }

    const { files } = await this.storageRepository.readJsonFile<{ files?: Record<string, string> }>(manifestPath);
    return new Map(Object.entries(files ?? {}));
  }

  private async writeManifest(root: string, manifest: FamilyManifest) {
    const manifestPath = path.posix.join(root, FAMILY_MANIFEST_FILENAME);
    const partialPath = `${manifestPath}.partial`;
    const content = JSON.stringify({ version: 1, files: Object.fromEntries(manifest) });

    await this.storageRepository.createOrOverwriteFile(partialPath, Buffer.from(content));
    await this.storageRepository.rename(partialPath, manifestPath);
  }
}

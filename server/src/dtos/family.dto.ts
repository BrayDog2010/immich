import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';
import type { SystemConfig } from 'src/dtos/config.dto.js';
import type { FamilySyncState } from 'src/types.js';
import { getNextFamilySyncAt } from 'src/utils/family.js';

export class FamilyStatusResponseDto extends createZodDto({
  enabled: z.boolean().describe('Whether photos are copied to the family folder'),
  intervalDays: z.int().describe('Number of days between automatic syncs'),
  isIncluded: z.boolean().describe('Whether the photos of the current user are copied to the family folder'),
  lastSyncAt: z.string().nullable().describe('When the last successful sync started'),
  nextSyncAt: z.string().nullable().describe('When the next automatic sync is due'),
  copied: z.int().describe('Number of files the last sync copied'),
  skipped: z.int().describe('Number of files the last sync skipped because they were already copied'),
  failed: z.int().describe('Number of files the last sync could not copy'),
  error: z.string().nullable().describe('Why the last sync could not run'),
  accountId: z.string().nullable().describe('ID of the Family account whose photos the Family page shows'),
  libraryId: z
    .string()
    .nullable()
    .describe('ID of the Family library that searches from the Family page are limited to'),
}) {}

export const mapFamilyStatus = ({
  config,
  state,
  accountId,
  libraryId,
  userId,
}: {
  config: SystemConfig['family'];
  state: FamilySyncState | null;
  accountId: string | null;
  libraryId: string | null;
  userId: string;
}): FamilyStatusResponseDto => {
  const lastSyncAt = state?.lastSyncAt ?? null;

  return {
    enabled: config.enabled,
    intervalDays: config.intervalDays,
    isIncluded: config.syncedUserIds.includes(userId),
    lastSyncAt,
    nextSyncAt:
      config.enabled && lastSyncAt ? getNextFamilySyncAt(lastSyncAt, config.intervalDays).toUTC().toISO() : null,
    copied: state?.copied ?? 0,
    skipped: state?.skipped ?? 0,
    failed: state?.failed ?? 0,
    error: state?.error ?? null,
    accountId,
    libraryId,
  };
};

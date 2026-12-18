import { QueryKeys } from '#lib/queries/query-keys.ts';
import { getFamilyStatus } from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

export const getFamilyStatusQuery = () =>
  queryOptions({
    queryKey: QueryKeys.family(),
    queryFn: ({ signal }) => getFamilyStatus({ signal }),
    staleTime: 0,
  });

import { queryClient } from '#lib/queries/client.ts';
import { getFamilyStatusQuery } from '#lib/queries/family.query.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import type { PageLoad } from './$types';

export const load = (async ({ url }) => {
  await authenticate(url);
  await queryClient.query(getFamilyStatusQuery());
  const $t = await getFormatter();

  return {
    meta: {
      title: $t('family'),
    },
  };
}) satisfies PageLoad;

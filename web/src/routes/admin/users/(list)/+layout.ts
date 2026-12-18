import { queryClient } from '#lib/queries/client.ts';
import { getFamilyStatusQuery } from '#lib/queries/family.query.ts';
import { searchUsersAdminQuery } from '#lib/queries/user-admin.query.ts';
import { authenticate } from '#lib/utils/auth.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import type { LayoutLoad } from './$types';

export const load = (async ({ url }) => {
  await authenticate(url, { admin: true });
  await Promise.all([queryClient.query(searchUsersAdminQuery()), queryClient.query(getFamilyStatusQuery())]);
  const $t = await getFormatter();

  return {
    meta: {
      title: $t('admin.user_management'),
    },
  };
}) satisfies LayoutLoad;

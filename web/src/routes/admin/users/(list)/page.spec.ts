import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import { page } from 'vitest/browser';
import Layout from './+layout.svelte';
import { load } from './+layout.ts';

test('does not list the Family account', async ({ data, render }) => {
  const family = factory.user({ name: 'Family', email: 'family@immich.invalid', isAdmin: false });
  const mom = factory.user({ name: 'Mom', email: 'mom@example.com', isAdmin: false });
  data.addUsers([family, mom]);
  Object.assign(data.familyStatus, { accountId: family.id });

  await render(Layout, load);

  await expect.element(page.getByText('mom@example.com')).toBeVisible();
  await expect.element(page.getByText('family@immich.invalid')).not.toBeInTheDocument();
});

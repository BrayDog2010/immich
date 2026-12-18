import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { getAssetActions } from '#lib/services/asset.service.ts';
import { getFormatter } from '#lib/utils/i18n.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect } from 'vitest';
import { page } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

test('says when the family folder is turned off', async ({ render, api }) => {
  await render(Page, load);

  await expect.element(page.getByText('family_disabled')).toBeVisible();
  expect(api.getTimeBuckets).not.toHaveBeenCalled();
});

test('says when the first sync has not run yet', async ({ data, render }) => {
  Object.assign(data.familyStatus, { enabled: true });

  await render(Page, load);

  await expect.element(page.getByText('family_not_synced')).toBeVisible();
});

test('shows the photos of the Family account like the Photos page', async ({ data, render, settle, api }) => {
  const accountId = crypto.randomUUID();
  Object.assign(data.familyStatus, { enabled: true, accountId });

  await render(Page, load);
  await settle();

  expect(api.getTimeBuckets).toHaveBeenCalledWith(
    expect.objectContaining({ params: expect.objectContaining({ userId: accountId }) }),
  );
  await expect.element(page.getByText('family_no_photos')).toBeVisible();
});

test('hides the Family link in the sidebar until the family folder is turned on', async ({ render, app }) => {
  await render(Page, load);

  await expect.element(app.sidebar.root.getByRole('link', { name: 'family', exact: true })).not.toBeInTheDocument();
});

test('shows the Family link in the sidebar once the family folder is turned on', async ({ data, render, app }) => {
  data.userConfig.family.enabled = true;
  Object.assign(data.familyStatus, { enabled: true });

  await render(Page, load);

  await expect.element(app.sidebar.root.getByRole('link', { name: 'family', exact: true })).toBeVisible();
});

test('lets an admin manage the photos of the Family account', async ({ data, render }) => {
  const accountId = crypto.randomUUID();
  Object.assign(data.familyStatus, { enabled: true, accountId });

  await render(Page, load);
  const actions = getAssetActions(await getFormatter(), factory.asset({ ownerId: accountId }));

  expect(authManager.canManageAsset(accountId)).toBe(true);
  expect(actions.Favorite.$if?.()).toBe(true);
  expect(actions.PermanentlyDelete.$if?.()).toBe(true);
  expect(actions.Trash.$if?.()).toBe(false);
  expect(actions.Archive.$if?.()).toBe(false);
  expect(actions.Lock.$if?.()).toBe(false);
});

test('does not let other users manage the photos of the Family account', async ({ data, render }) => {
  const accountId = crypto.randomUUID();
  data.user.isAdmin = false;
  Object.assign(data.familyStatus, { enabled: true, accountId });

  await render(Page, load);
  const actions = getAssetActions(await getFormatter(), factory.asset({ ownerId: accountId }));

  expect(authManager.canManageAsset(accountId)).toBe(false);
  expect(actions.Favorite.$if?.()).toBe(false);
  expect(actions.PermanentlyDelete.$if?.()).toBe(false);
});

<script lang="ts">
  import SettingInputField from '#lib/components/shared-components/settings/SettingInputField.svelte';
  import SettingSwitch from '#lib/components/shared-components/settings/SettingSwitch.svelte';
  import SystemConfigButtonRow from '#lib/components/shared-components/settings/SystemConfigButtonRow.svelte';
  import { SettingInputFieldType } from '#lib/constants.ts';
  import { createMutation, createPreloadedQuery } from '#lib/queries/client.ts';
  import { getAdminConfigQuery } from '#lib/queries/config-admin.query.ts';
  import { getFamilyStatusQuery } from '#lib/queries/family.query.ts';
  import { createJobMutation } from '#lib/queries/queue.query.ts';
  import { searchUsersAdminQuery } from '#lib/queries/user-admin.query.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { FamilyRenameStyle, ManualJobName } from '@immich/sdk';
  import { Alert, Button, Checkbox, Field, Label, Select, Text } from '@immich/ui';
  import { mdiAlertCircleOutline, mdiSync } from '@mdi/js';
  import { cloneDeep } from 'lodash-es';
  import { DateTime } from 'luxon';
  import { t } from 'svelte-i18n';
  import { fade } from 'svelte/transition';

  const configQuery = createPreloadedQuery(getAdminConfigQuery);
  const usersQuery = createPreloadedQuery(searchUsersAdminQuery);
  const statusQuery = createPreloadedQuery(getFamilyStatusQuery);
  const config = $derived(configQuery.data);
  const status = $derived(statusQuery.data);
  const users = $derived(usersQuery.data.filter(({ id }) => id !== status.accountId));

  let configToEdit = $state(cloneDeep(configQuery.data));

  const sync = createMutation(() =>
    createJobMutation({ success: { toast: 'family_sync_started' }, error: { toast: 'errors.unable_to_submit_job' } }),
  );

  const formatDate = (iso: string) => DateTime.fromISO(iso).toLocaleString(DateTime.DATETIME_MED, { locale: $locale });

  const toggleSynced = (userId: string) => {
    const synced = configToEdit.family.syncedUserIds;
    configToEdit.family.syncedUserIds = synced.includes(userId)
      ? synced.filter((id) => id !== userId)
      : [...synced, userId];
  };
</script>

<div>
  <div in:fade={{ duration: 500 }}>
    <form autocomplete="off" onsubmit={(event) => event.preventDefault()}>
      <div class="ms-4 mt-4 flex flex-col gap-4">
        <SettingSwitch
          title={$t('family_enabled')}
          subtitle={$t('family_enabled_description')}
          key="family.enabled"
          bind:checked={configToEdit.family.enabled}
          isEdited={configToEdit.family.enabled !== config.family.enabled}
        />

        <SettingInputField
          inputType={SettingInputFieldType.TEXT}
          label={$t('family_folder_path')}
          description={$t('family_folder_path_description')}
          key="family.folder"
          bind:value={configToEdit.family.folder}
          required={true}
          isEdited={configToEdit.family.folder !== config.family.folder}
        />

        <SettingInputField
          inputType={SettingInputFieldType.NUMBER}
          label={$t('family_sync_interval')}
          description={$t('family_sync_interval_description')}
          key="family.intervalDays"
          min={1}
          max={365}
          bind:value={configToEdit.family.intervalDays}
          required={true}
          isEdited={configToEdit.family.intervalDays !== config.family.intervalDays}
        />

        <Field label={$t('family_rename_style')} description={$t('family_rename_style_description')}>
          <Select
            bind:value={configToEdit.family.renameStyle}
            options={[
              { label: $t('family_rename_style_number'), value: FamilyRenameStyle.Number },
              { label: $t('family_rename_style_letter'), value: FamilyRenameStyle.Letter },
              { label: $t('family_rename_style_time'), value: FamilyRenameStyle.Time },
            ]}
          />
        </Field>

        <SettingSwitch
          title={$t('family_use_storage_template')}
          subtitle={$t('family_use_storage_template_description', {
            values: { template: configToEdit.storageTemplate.template },
          })}
          key="family.useStorageTemplate"
          bind:checked={configToEdit.family.useStorageTemplate}
          isEdited={configToEdit.family.useStorageTemplate !== config.family.useStorageTemplate}
        />

        <div>
          <Text fontWeight="medium" size="small" color="primary">{$t('family_people_not_to_sync')}</Text>
          <Text size="small" color="muted" class="mb-2">{$t('family_people_not_to_sync_description')}</Text>
          <div class="flex flex-col gap-2">
            {#each users as user (user.id)}
              <div class="flex items-center gap-2">
                <Checkbox
                  size="tiny"
                  id="family-not-synced-{user.id}"
                  checked={!configToEdit.family.syncedUserIds.includes(user.id)}
                  onCheckedChange={() => toggleSynced(user.id)}
                />
                <Label label="{user.name} ({user.email})" for="family-not-synced-{user.id}" size="small" />
              </div>
            {/each}
          </div>
        </div>

        {#if config.family.enabled}
          <div class="flex flex-col gap-1">
            {#if status.lastSyncAt}
              <Text size="small">{$t('family_last_sync', { values: { date: formatDate(status.lastSyncAt) } })}</Text>
              <Text size="small" color="muted">
                {$t('family_last_sync_result', {
                  values: { copied: status.copied, skipped: status.skipped, failed: status.failed },
                })}
              </Text>
            {:else}
              <Text size="small">{$t('family_not_synced')}</Text>
            {/if}
            <Text size="small">
              {status.nextSyncAt
                ? $t('family_next_sync', { values: { date: formatDate(status.nextSyncAt) } })
                : $t('family_next_sync_pending')}
            </Text>

            {#if status.error}
              <Alert color="danger" icon={mdiAlertCircleOutline} title={$t('family_sync_failed')} class="mt-2">
                <Text size="small">{status.error}</Text>
              </Alert>
            {/if}

            <div class="mt-2">
              <Button
                size="small"
                shape="round"
                leadingIcon={mdiSync}
                disabled={sync.isPending}
                onclick={() => sync.mutate([{ jobCreateDto: { name: ManualJobName.FamilySync } }])}
              >
                {$t('family_sync_now')}
              </Button>
            </div>
          </div>
        {/if}

        <SystemConfigButtonRow bind:configToEdit keys={['family']} />
      </div>
    </form>
  </div>
</div>

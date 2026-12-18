<script lang="ts">
  import ActionMenuItem from '#lib/components/ActionMenuItem.svelte';
  import UserPageLayout from '#lib/components/layouts/UserPageLayout.svelte';
  import EmptyPlaceholder from '#lib/components/shared-components/EmptyPlaceholder.svelte';
  import ButtonContextMenu from '#lib/components/shared-components/context-menu/ButtonContextMenu.svelte';
  import AssetSelectControlBar from '#lib/components/timeline/AssetSelectControlBar.svelte';
  import Timeline from '#lib/components/timeline/Timeline.svelte';
  import DeleteAssetsAction from '#lib/components/timeline/actions/DeleteAssetsAction.svelte';
  import DownloadAction from '#lib/components/timeline/actions/DownloadAction.svelte';
  import SelectAllAction from '#lib/components/timeline/actions/SelectAllAction.svelte';
  import { assetMultiSelectManager } from '#lib/managers/asset-multi-select-manager.svelte.ts';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { TimelineManager } from '#lib/managers/timeline-manager/timeline-manager.svelte.ts';
  import { createPreloadedQuery } from '#lib/queries/client.ts';
  import { getFamilyStatusQuery } from '#lib/queries/family.query.ts';
  import { getAssetBulkActions } from '#lib/services/asset.service.ts';
  import { AssetVisibility } from '@immich/sdk';
  import { ActionButton } from '@immich/ui';
  import { mdiDotsVertical } from '@mdi/js';
  import { t } from 'svelte-i18n';
  import type { PageData } from './$types';

  type Props = {
    data: PageData;
  };

  let { data }: Props = $props();
  let timelineManager = $state<TimelineManager>() as TimelineManager;

  const query = createPreloadedQuery(getFamilyStatusQuery);
  const status = $derived(query.data);
  const options = $derived({
    userId: status.accountId ?? undefined,
    visibility: AssetVisibility.Timeline,
    withStacked: true,
  });
</script>

<UserPageLayout hideNavbar={assetMultiSelectManager.selectionActive} title={data.meta.title} scrollbar={false}>
  {#if status.enabled && status.accountId}
    <Timeline enableRouting={true} bind:timelineManager {options} assetInteraction={assetMultiSelectManager}>
      {#snippet empty()}
        <EmptyPlaceholder text={$t('family_no_photos')} class="mx-auto mt-10" />
      {/snippet}
    </Timeline>
  {:else}
    <EmptyPlaceholder text={status.enabled ? $t('family_not_synced') : $t('family_disabled')} class="mx-auto mt-10" />
  {/if}
</UserPageLayout>

{#if assetMultiSelectManager.selectionActive}
  <AssetSelectControlBar>
    {const Actions = $derived(getAssetBulkActions($t))}
    <SelectAllAction {timelineManager} assetInteraction={assetMultiSelectManager} />

    {#if authManager.user.isAdmin}
      <ActionButton action={Actions.CreateSharedLink} />
      <ActionButton action={Actions.AddToAlbum} />
      <ActionButton action={Actions.Favorite} />
      <ActionButton action={Actions.Unfavorite} />

      <ButtonContextMenu icon={mdiDotsVertical} title={$t('menu')}>
        <DownloadAction menuItem />
        <ActionMenuItem action={Actions.ChangeDate} />
        <ActionMenuItem action={Actions.ChangeDescription} />
        <ActionMenuItem action={Actions.ChangeLocation} />
        <DeleteAssetsAction menuItem force onAssetDelete={(assetIds) => timelineManager.removeAssets(assetIds)} />
      </ButtonContextMenu>
    {:else}
      <DownloadAction />
    {/if}
  </AssetSelectControlBar>
{/if}

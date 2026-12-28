<script lang="ts">
  import AccountAvatar from "@/components/app/iam/accounts/avatars/account-avatar.svelte";

  import { AccountRecord } from "@/data/model/iam/accounts/record";

  import type { DataTableCellBaseProps } from "@/components/app/datasource-table/types";

  let { record: accountRecord }: DataTableCellBaseProps<AccountRecord> = $props();

  let { name, email, picture_url: pictureUrl } = $derived(accountRecord);
</script>

<AccountAvatar {name} {email} {pictureUrl} size="sm" showName />

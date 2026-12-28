<script lang="ts">
  import InputField from "@/components/app/forms/fields/input/input-field.svelte";

  import { FieldGroup, FieldSet } from "@/components/ui/field";
  import { OrganizationRecord } from "@/data/model/iam/organizations/record";

  import type { FormBaseProps } from "@/components/app/forms/form.types";

  interface Props extends FormBaseProps {
    organization: OrganizationRecord;
  }
  let { organization, fieldErrors, onValueChange }: Props = $props();

  let resource: string = OrganizationRecord.type;

  let name: string = $derived(organization.name);

  $effect(() => {
    onValueChange({ name });
  });
</script>

<FieldSet class="p-1">
  <FieldGroup>
    <InputField
      name="{resource}/name"
      label="Name"
      placeholder="Organization Name"
      required
      errors={fieldErrors["name"]}
      value={name}
      oninput={(e) => (name = e.currentTarget.value)}
    />
  </FieldGroup>
</FieldSet>

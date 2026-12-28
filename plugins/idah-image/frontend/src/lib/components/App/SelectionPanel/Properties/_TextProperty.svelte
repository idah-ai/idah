<script lang="ts">
  import Input from "$lib/components/ui/Input/Input.svelte";
  import * as Field from "$lib/components/ui/Field";

  import {
    formatConformity,
    previousValueText,
    propertyFullfilled,
    valueForProperty,
  } from "$lib/components/App/SelectionPanel";

  import type { IConfigProperty } from "$idah/v2/types";

  interface Props {
	  property: IConfigProperty;
	  value: unknown;
	  onValueChange: (v: string) => void;
	  disabled: boolean;
	  placeholder?: string;
    validationOverride?: boolean;
  }

  let {
    property,
    value,
    onValueChange,
    disabled,
    placeholder,
    validationOverride,
  }: Props = $props();

  // Only a well-typed value reaches the input; a wrong-typed one is put aside.
  const safeValue = $derived(valueForProperty(value, property) as string | undefined);
  const putAside = $derived(value != undefined && safeValue === undefined);
  const invalid = $derived(validationOverride ?? !propertyFullfilled(value, property));

  const format = $derived(invalid ? formatConformity(value, property) : []);
  const formatters = new Map<string, (v: unknown) => string>([
    ["type", (_: unknown) => `${property.label}: the stored value doesn't match this property's type`],
    ["required", (_: unknown) => [property.label, "is required"].join(" ")],
    [
      "minimum",
      (v: unknown) =>
        [property.label, "should contains at least", v, ["character", Number(v) > 1 ? "s" : ""].join("")].join(" "),
    ],
    [
      "maximum",
      (v: unknown) =>
        [property.label, "should contains no more than", v, ["character", Number(v) > 1 ? "s" : ""].join("")].join(" "),
    ],
    ["step", (v: unknown) => [property.label, "required step", v].join(" ")],
  ]);
</script>

<Field.Field>
  <Field.Label for={property.id} class="text-xs" required={property.required}>
    {property.label}
  </Field.Label>

  <Input
    id={property.id}
    aria-invalid={invalid}
    class="placeholder:text-xs"
    type="text"
    {disabled}
    {placeholder}
    value={safeValue}
    onchange={(e) => onValueChange(e.currentTarget.value)}
  />

  {#if putAside}
    <p class="text-amber-600 text-[10px]">Previous value: {previousValueText(value)}, no longer valid</p>
  {/if}

  {#if property.description}
    <Field.Description class="text-[10px]">{property.description}</Field.Description>
  {/if}

  {#if invalid}
    <ul class="text-xs">
      {#each format as entry, index (index)}
        {@const [k, v] = entry}
        {@const formatter = formatters.get(k)}

        {#if formatter && formatter(v)}
          <li style:color="red">{formatter(v)}</li>
        {/if}
      {/each}
    </ul>
  {/if}
</Field.Field>

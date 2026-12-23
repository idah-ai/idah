<script lang="ts">
  import Text from "$lib/components/ui/Text/Text.svelte";

  import BooleanProperty from "$lib/components/App/SelectionPanel/Properties/_BooleanProperty.svelte";
  import IntegerProperty from "$lib/components/App/SelectionPanel/Properties/_IntegerProperty.svelte";
  import MultipleSelectProperty from "$lib/components/App/SelectionPanel/Properties/_MultipleSelectProperty.svelte";
  import SingleSelectProperty from "$lib/components/App/SelectionPanel/Properties/_SingleSelectProperty.svelte";
  import TextProperty from "$lib/components/App/SelectionPanel/Properties/_TextProperty.svelte";

  import type { IConfigProperty } from "$idah/v2/types";
  import type { IVideoAnnotationValue } from "$lib/types";

  type Props = {
    properties: IConfigProperty[];
    annotationValue: IVideoAnnotationValue;
    onValueChange: (property: IConfigProperty, value: string | number | string[] | boolean | undefined) => void;
    disabled: boolean;
    showTitle?: boolean;
    placeholder?: string;
    validationOverride?: boolean;
  };

  let {
    properties,
    annotationValue,
    onValueChange,
    disabled,
    showTitle = true,
    placeholder,
    validationOverride,
  }: Props = $props();
</script>

<!-- A safety net: a property that fails to render shows a short notice in its
     row and the rest of the panel keeps working. The fix for a stale value is
     valueForProperty, not this boundary. -->
<svelte:boundary onerror={(error) => console.error("properties section failed", error)}>
  <section class="flex flex-col gap-2">
    {#if showTitle}
      <div class="flex flex-row items-center gap-2">
        <Text size="sm" weight="semibold">Properties</Text>
      </div>
    {/if}

    {#each properties as property, i (`${property.id}-${i}`)}
      <svelte:boundary onerror={(error) => console.error("property row failed", error)}>
        <div class="flex flex-col gap-1">
          {#if property.type === "text"}
            <TextProperty
              {property}
              value={annotationValue.properties?.[property.id]}
              onValueChange={(v: any) => onValueChange(property, v)}
              {placeholder}
              {validationOverride}
              {disabled}
            />
          {:else if property.type === "integer"}
            <IntegerProperty
              {property}
              value={annotationValue.properties?.[property.id]}
              onValueChange={(v: any) => onValueChange(property, v)}
              {placeholder}
              {validationOverride}
              {disabled}
            />
          {:else if property.type === "boolean"}
            <BooleanProperty
              {property}
              value={annotationValue.properties?.[property.id]}
              onValueChange={(v: any) => onValueChange(property, v)}
              {placeholder}
              {validationOverride}
              {disabled}
            />
          {:else if property.type === "single-select"}
            <SingleSelectProperty
              {property}
              value={annotationValue.properties?.[property.id]}
              onValueChange={(v: any) => onValueChange(property, v)}
              {placeholder}
              {validationOverride}
              {disabled}
            />
          {:else if property.type === "multi-select"}
            <MultipleSelectProperty
              {property}
              value={annotationValue.properties?.[property.id]}
              onValueChange={(v: any) => onValueChange(property, v)}
              {placeholder}
              {validationOverride}
              {disabled}
            />
          {/if}
        </div>

        {#snippet failed()}
          <p class="text-destructive text-xs">This property can't be displayed</p>
        {/snippet}
      </svelte:boundary>
    {/each}
  </section>

  {#snippet failed()}
    <p class="text-destructive text-xs">This property can't be displayed</p>
  {/snippet}
</svelte:boundary>

<script lang="ts">
  import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
  } from "$lib/components/ui/Tooltip";

  interface Props {
    name: string;
  }
  let { name }: Props = $props();

</script>

<TooltipProvider ignoreNonKeyboardFocus>
  <Tooltip>
    <TooltipTrigger class="truncate">
      {name}
    </TooltipTrigger>

    <TooltipContent>{name}</TooltipContent>
  </Tooltip>
</TooltipProvider>

<script lang="ts">
  import { marked } from "marked";

  import { cn } from "@/utils";

  interface Props {
    value: string | null;
    class?: string | null;
  }
  let { value, class: className }: Props = $props();

  // const renderer = {
  //   heading(token: Tokens.Heading) {},
  // };

  function parseMarkdown(text: string): string {
    marked.setOptions({
      renderer: new marked.Renderer(),
      gfm: true,
      breaks: true,
    });

    // marked.use({renderer})

    return marked.parse(text).toString();
  }
</script>

<div class={cn("", className)}>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -->
  {@html parseMarkdown(value ?? "")}
</div>

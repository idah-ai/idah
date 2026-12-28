# Code readability and comments

The [project convention](../AGENTS.md#code-readability--comments) applies to developers and AI agents working on the frontend, backend, shared library, and plugins.

## Deciding what to keep

- **Frontend** — Remove `// Props` above `interface Props`. Keep the [entry card comment](../app/frontend/src/lib/components/app/datasets/entries/cards/EntryCard.svelte) explaining that polling takes over after the initial progress value. It explains why the component reads that value only once.
- **Backend** — Remove `# permission check` after `authorize_creation(record.project.id)`. Keep the [note update rule](../app/dataset/app/service/note_feed/service.rb) explaining which content must survive a partial update.
- **Plugins** — Remove `# Use AAC audio codec` next to the FFmpeg arguments `"-c:a", "aac"`. Keep the [timestamp explanation](../plugins/idah-video/backends/media/idah_video/processor/ffmpeg.rb) because it connects the muxer delay to inaccurate frame seeking.
- **Backend** — A comment above `note_feeds.find!(id)` saying “Find the note feed” adds nothing. Keep the [note update rule](../app/dataset/app/service/note_feed/service.rb) that a note must retain feedback keys or Markdown content. It explains what the update must enforce even when the client sends a partial change.
- **Plugins** — A comment that repeats the name of a method call can go. Keep the [video timestamp explanation](../plugins/idah-video/backends/media/idah_video/processor/ffmpeg.rb) so a future change accounts for how FFmpeg handles timestamps.

Preserve API documentation, examples, and headings that help readers navigate complex code. Check for tool directives before deleting a comment. Ruby's `# frozen_string_literal: true`, TypeScript's `// @ts-expect-error`, and Svelte's `<!-- svelte-ignore ... -->` all have effects beyond the text a reader sees.

## Repository cleanup

The [comment cleanup](https://app.clickup.com/t/1an0rtjqzb9) added the convention to `AGENTS.md` and removed repetitive labels and narration from Svelte components, TypeScript utilities, Ruby services, shared code, plugins, and the plugin template. The review covered both standalone and inline comments.

To verify a similar cleanup, review the source diff for accidental changes to code and tool directives. Compare the compiled Svelte output as well. Deleting a markup comment between elements can change whitespace in the rendered page.

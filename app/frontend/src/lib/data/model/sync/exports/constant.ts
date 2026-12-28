import type { LabelValue } from "@/utils/types";

export const includeMedias: Array<LabelValue<string>> = [
  {
    label: "No medias",
    value: "none",
    description: "No media files will be exported.",
  },
  {
    label: "Original medias",
    value: "original",
    description: "Only original media files will be exported.",
  },
  {
    label: "All medias",
    value: "all",
    description: "Original and other processed media files will be exported.",
  },
];

/** How invalid annotations (errors under the dataset's current version) are exported. */
export const invalidAnnotations: Array<LabelValue<string>> = [
  {
    label: "Include",
    value: "include",
    description: "Export everything, as today.",
  },
  {
    label: "Exclude",
    value: "exclude",
    description: "Skip invalid annotations; warnings and unchecked annotations are kept.",
  },
  {
    label: "Exclude entries",
    value: "exclude_entries",
    description: "Skip entries that contain an invalid annotation.",
  },
];

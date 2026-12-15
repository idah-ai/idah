// ---------------------------------------------------------------------------
// label-config-check.ts — host required / format checks (V2)
// ---------------------------------------------------------------------------
//
// The required and format checks that each plugin used to carry a copy of
// (`requiredFullfilled` / `conformToformat` in the plugin's `SelectionPanel`).
// This is the single host implementation; the plugins will call it through the
// driver contract in a later step.
//
// Behaviour is kept identical to the plugin copies, quirks included:
//   - `""` (text) and `[]` (multi-select) count as filled;
//   - `maximum: 0` means no maximum, and a null `minimum` means 0;
//   - a multi-select's `maximum` defaults to the number of options;
//   - a property with an unknown type fails every format check.
//
// The shared cases in `common/data/label_config_cases.json` pin this behaviour
// and are run by `label-config-check.test.ts`.

import type { IConfigProperty, IConfigPropertyFormat, IConfigPropertyOption } from "../types";

/**
 * Check that all required properties have values.
 * Properties are expected to already be filtered by visibility via the driver.
 */
export function requiredFullfilled(
  value: Record<string, unknown> | undefined,
  properties: IConfigProperty[] = [],
): boolean {
  return properties
    .filter((p) => p.required)
    .every(
      (p) =>
        (value?.[p.id] as string | number | boolean | string[] | undefined) != undefined &&
        conformToformat(value?.[p.id] as string | number | boolean | string[] | undefined, p),
    );
}

const formatValidators = new Map([
  [
    "text",
    {
      minimum: (v: string, format: IConfigPropertyFormat) => (v?.length || 0) >= (format.minimum || 0),
      maximum: (v: string, format: IConfigPropertyFormat) => (v?.length || 0) <= (format.maximum || v?.length || 0),
      step: (_v: string, _format: IConfigPropertyFormat) => true,
      options: (_v: string, _format: IConfigPropertyFormat) => true,
      info: (_v: string) => true,
    },
  ],
  [
    "integer",
    {
      minimum: (v: number, format: IConfigPropertyFormat) => (v || 0) >= (format.minimum || 0),
      maximum: (v: number, format: IConfigPropertyFormat) => (v || 0) <= (format.maximum || v),
      step: (v: number, format: IConfigPropertyFormat) =>
        !((v - (format.minimum || 0)) % (format.step || 1)) || v == format.maximum,
      options: (_v: number, _format: IConfigPropertyFormat) => true,
      info: (_v: number) => true,
    },
  ],
  [
    "boolean",
    {
      minimum: (_v: boolean, _format: IConfigPropertyFormat) => true,
      maximum: (_v: boolean, _format: IConfigPropertyFormat) => true,
      step: (_v: boolean, _format: IConfigPropertyFormat) => true,
      options: (_v: boolean, _format: IConfigPropertyFormat) => true,
      info: (_v: boolean) => true,
    },
  ],
  [
    "single-select",
    {
      minimum: (_v: string, _format: IConfigPropertyFormat) => true,
      maximum: (_v: string, _format: IConfigPropertyFormat) => true,
      step: (_v: string, _format: IConfigPropertyFormat) => true,
      options: (v: string, format: IConfigPropertyFormat) => !!format.options?.map((o) => o.id).includes(v),
      info: (_v: string) => true,
    },
  ],
  [
    "multi-select",
    {
      minimum: (v: string[], format: IConfigPropertyFormat) => v?.length >= (format.minimum || 0),
      maximum: (v: string[], format: IConfigPropertyFormat) =>
        (v?.length || 0) <= (format.maximum || format.options?.length || 0),
      step: (_v: string[], _format: IConfigPropertyFormat) => true,
      options: (v: string[], format: IConfigPropertyFormat) => {
        const optionIds = format.options?.map((o) => o.id);
        return v?.every((s) => optionIds?.includes(s));
      },
      info: (_v: string[]) => true,
    },
  ],
]);

/**
 * Whether a value conforms to a property's format. An unknown type fails every
 * format check.
 */
export function conformToformat(
  value: string | number | string[] | boolean | undefined,
  propertyField: IConfigProperty,
): boolean {
  const validator = formatValidators.get(propertyField.type);

  if (!validator) return false;

  return Object.entries(propertyField.format).every(
    ([k, _v]: [k: string, _v: string | number | Array<IConfigPropertyOption>]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fn = (validator as Record<string, any>)[k];
      if (!fn) return true;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (fn as (v: any, fmt: IConfigPropertyFormat) => boolean)(value, propertyField.format);
    },
  );
}

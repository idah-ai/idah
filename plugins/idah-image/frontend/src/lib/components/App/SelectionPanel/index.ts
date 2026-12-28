import type { IConfigProperty, IConfigPropertyFormat } from "$idah/v2/types";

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

export function propertyFullfilled(value: unknown, property: IConfigProperty) {
  return property.required
    ? value != undefined && conformToformat(value, property)
    : value == undefined || conformToformat(value, property);
}

// The type rule for each property type, mirroring AnnotationValidator::TYPE_CHECKS
// (app/dataset/app/util/annotation_validator.rb). A value of the wrong type fails
// conformance before any per-key validator runs, so nothing can throw.
const TYPE_CHECKS: Record<string, (value: unknown) => boolean> = {
  text: (v) => typeof v === "string",
  integer: (v) => Number.isInteger(v),
  boolean: (v) => v === true || v === false,
  "single-select": (v) => typeof v === "string",
  "multi-select": (v) => Array.isArray(v) && v.every((item) => typeof item === "string"),
};

/** Whether a value matches a property type. An unknown type never matches. */
export function typeMatches(value: unknown, type: string): boolean {
  const check = TYPE_CHECKS[type];
  return check ? check(value) : false;
}

/**
 * The value a property component should display: the stored value when it
 * matches the property's type, otherwise undefined. A wrong-typed value is put
 * aside (shown as unset) instead of being handed to bits-ui or an input, so
 * nothing throws. The stored value is left unchanged until the annotator edits
 * it.
 */
export function valueForProperty(
  value: unknown,
  property: IConfigProperty,
): string | number | string[] | boolean | undefined {
  if (value == undefined) return undefined;
  if (!typeMatches(value, property.type)) return undefined;
  return value as string | number | string[] | boolean;
}

/** A short, read-only rendering of a value that was put aside (cut at 40 chars). */
export function previousValueText(value: unknown): string {
  let json: string;
  try {
    json = JSON.stringify(value) ?? String(value);
  } catch {
    json = String(value);
  }
  return json.length > 40 ? `${json.slice(0, 40)}…` : json;
}

// Per-key format validators, shared by `conformToformat` (the pass/fail check)
// and `formatConformity` (the error-message detail). One list, so the two can't
// disagree.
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
export function conformToformat(value: unknown, propertyField: IConfigProperty): boolean {
  if (!typeMatches(value, propertyField.type)) return false;

  const validator = formatValidators.get(propertyField.type);

  if (!validator) return false;

  return Object.entries(propertyField.format).every(
    ([k, _v]: [k: string, _v: string | number | Array<{ id: string; label: string }>]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fn = (validator as Record<string, any>)[k];
      if (!fn) return true;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (fn as (v: any, fmt: IConfigPropertyFormat) => boolean)(value, propertyField.format);
    },
  );
}

export function formatConformity(value: unknown, propertyField: IConfigProperty): [string, unknown][] {
  const result: [string, unknown][] = [];

  if (propertyField.required && value == undefined) {
    result.push(["required", propertyField.required]);
  }

  // A wrong-typed value fails conformance before any per-key validator runs, so
  // the format validators (which assume the right type) never see it.
  if (value != undefined && !typeMatches(value, propertyField.type)) {
    return [["type", propertyField.type]];
  }

  const validator = formatValidators.get(propertyField.type);

  for (const [k] of Object.entries(propertyField.format)) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fn = (validator as Record<string, any>)?.[k];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (!fn || !(fn as (v: any, fmt: IConfigPropertyFormat) => boolean)(value, propertyField.format)) {
      if (k === "options") {
        result.push([k, propertyField.format[k as "options"]?.map((o) => o.label)]);
      } else {
        result.push([k, propertyField.format[k as keyof IConfigPropertyFormat]]);
      }
    }
  }

  return result;
}

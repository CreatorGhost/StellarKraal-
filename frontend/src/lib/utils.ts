export type ClassValue =
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | ClassValue[];

/** Merge class names, recursively flattening arrays and filtering falsy values. */
export function cn(...classes: ClassValue[]): string {
  const flatten = (values: ClassValue[]): string[] =>
    values.flatMap((value) => (Array.isArray(value) ? flatten(value) : value ? [String(value)] : []));

  return flatten(classes).join(' ');
}

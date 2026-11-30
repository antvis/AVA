import { Ajv2020 } from 'ajv/dist/2020';

import ossieSchema from './ossie-schema.json';

import type { ErrorObject } from 'ajv';

const validate = new Ajv2020({ allErrors: true }).compile(ossieSchema);

/**
 * @param value A parsed value to check against the bundled Ossie JSON Schema.
 * @returns Whether the value conforms to the schema.
 */
export function isOssieModel(value: unknown): boolean {
  return validate(value);
}

/**
 * @param value A parsed value to check against the bundled Ossie JSON Schema.
 * @returns All Ajv errors with their JSON Pointer paths, or an empty array for a valid model.
 */
export function getOssieModelErrors(value: unknown): ErrorObject[] {
  validate(value);
  return validate.errors ?? [];
}

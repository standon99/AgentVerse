import type { JsonSchema, JsonValue } from '@agent-village/sim';

/**
 * Checks a value against the subset of JSON Schema the sim's plan schema uses: type, enum, const,
 * anyOf, properties, required, additionalProperties: false, items, min/maxItems, minimum/maximum,
 * pattern and min/maxLength. Returns readable problems with their paths; empty means valid.
 *
 * A schema guarantees shape, not sense, and some backends ignore parts of it (the Claude API drops
 * numeric and array bounds; small local models ignore what their grammar engine cannot express),
 * so every reply is checked here against the full schema, whatever produced it.
 */
export function checkJsonSchema(value: unknown, schema: JsonSchema, path = '$'): string[] {
  const problems: string[] = [];
  const at = (message: string): void => {
    problems.push(`${path}: ${message}`);
  };

  const anyOf = schema['anyOf'];
  if (Array.isArray(anyOf)) {
    const branches = anyOf.filter(isSchema);
    if (!branches.some((b) => checkJsonSchema(value, b, path).length === 0)) at(`matches none of the ${branches.length} allowed forms`);
  }
  if ('const' in schema && !sameJson(value, schema['const'] as JsonValue)) at(`must be ${JSON.stringify(schema['const'])}`);
  const allowed = schema['enum'];
  if (Array.isArray(allowed) && !allowed.some((a) => sameJson(value, a))) at(`${JSON.stringify(value)} is not one of ${summariseEnum(allowed)}`);

  const type = schema['type'];
  if (typeof type === 'string' && !hasType(value, type)) {
    at(`expected ${type}, got ${describeType(value)}`);
    return problems;
  }

  if (typeof value === 'number') {
    const min = schema['minimum'];
    const max = schema['maximum'];
    if (typeof min === 'number' && value < min) at(`${value} is below the minimum ${min}`);
    if (typeof max === 'number' && value > max) at(`${value} is above the maximum ${max}`);
  }
  if (typeof value === 'string') {
    const pattern = schema['pattern'];
    if (typeof pattern === 'string' && !new RegExp(pattern, 'u').test(value)) at(`"${value}" does not match ${pattern}`);
    const minLength = schema['minLength'];
    const maxLength = schema['maxLength'];
    if (typeof minLength === 'number' && value.length < minLength) at(`shorter than ${minLength} characters`);
    if (typeof maxLength === 'number' && value.length > maxLength) at(`longer than ${maxLength} characters`);
  }
  if (Array.isArray(value)) {
    const minItems = schema['minItems'];
    const maxItems = schema['maxItems'];
    if (typeof minItems === 'number' && value.length < minItems) at(`needs at least ${minItems} items`);
    if (typeof maxItems === 'number' && value.length > maxItems) at(`has ${value.length} items, at most ${maxItems} allowed`);
    const items = schema['items'];
    if (isSchema(items)) value.forEach((item, i) => problems.push(...checkJsonSchema(item, items, `${path}[${i}]`)));
  }
  if (isRecord(value)) {
    const props = isSchema(schema['properties']) ? (schema['properties'] as Record<string, JsonValue>) : {};
    const required = schema['required'];
    if (Array.isArray(required)) for (const key of required) if (typeof key === 'string' && !(key in value)) at(`missing "${key}"`);
    for (const [key, v] of Object.entries(value)) {
      const sub = props[key];
      if (isSchema(sub)) problems.push(...checkJsonSchema(v, sub, `${path}.${key}`));
      else if (schema['additionalProperties'] === false) at(`unexpected property "${key}"`);
    }
  }
  return problems;
}

/**
 * The schema without the keywords the Claude API's structured outputs do not support (numeric,
 * string and array bounds, patterns) and without `$schema`. Sent to backends; the full schema is
 * still enforced by `checkJsonSchema` on the reply.
 */
export function portableSchema(schema: JsonSchema): JsonSchema {
  return strip(schema) as JsonSchema;
}

const UNPORTABLE = new Set(['$schema', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'pattern', 'minItems', 'maxItems']);

function strip(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map((v: JsonValue) => strip(v));
  if (value === null || typeof value !== 'object') return value;
  const out: { [key: string]: JsonValue } = {};
  for (const [k, v] of Object.entries(value as { readonly [key: string]: JsonValue })) {
    if (!UNPORTABLE.has(k)) out[k] = strip(v);
  }
  return out;
}

function hasType(value: unknown, type: string): boolean {
  switch (type) {
    case 'object':
      return isRecord(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    default:
      return true;
  }
}

function describeType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function summariseEnum(values: readonly unknown[]): string {
  const shown = values.slice(0, 6).map((v) => JSON.stringify(v));
  return values.length > 6 ? `${shown.join(', ')} (and ${values.length - 6} more)` : shown.join(', ');
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function isSchema(v: unknown): v is JsonSchema {
  return isRecord(v);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

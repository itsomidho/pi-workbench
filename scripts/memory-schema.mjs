import fs from 'node:fs';

// Deliberately small schema interpreter: unsupported keywords fail at startup.
const supported = new Set(['$schema', '$id', 'title', 'type', 'additionalProperties', 'required', 'properties', 'items', 'minItems', 'maxItems', 'maxLength', 'minimum', 'pattern', 'enum', 'const', 'anyOf', 'allOf', 'if', 'then', 'not']);
function validateSchema(schema) {
  for (const key of Object.keys(schema)) if (!supported.has(key)) throw new Error(`Unsupported schema keyword: ${key}`);
  for (const child of Object.values(schema.properties ?? {})) validateSchema(child);
  for (const key of ['items', 'if', 'then', 'not']) if (schema[key]) validateSchema(schema[key]);
  for (const key of ['anyOf', 'allOf']) for (const child of schema[key] ?? []) validateSchema(child);
}
function conforms(schema, value) {
  if (schema.const !== undefined && value !== schema.const) return false;
  if (schema.enum && !schema.enum.includes(value)) return false;
  if (Array.isArray(schema.type) && !schema.type.some(type => conforms({ type }, value))) return false;
  if (schema.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) return false;
  if (schema.type === 'object' && (!value || typeof value !== 'object' || Array.isArray(value))) return false;
  if (schema.type === 'array' && !Array.isArray(value)) return false;
  if (schema.type === 'integer' && !Number.isInteger(value)) return false;
  if (schema.type === 'string' && typeof value !== 'string') return false;
  if (schema.type === 'boolean' && typeof value !== 'boolean') return false;
  if (schema.type === 'null' && value !== null) return false;
  if (schema.minimum !== undefined && value < schema.minimum) return false;
  if (typeof value === 'string' && ((schema.maxLength !== undefined && value.length > schema.maxLength) || (schema.pattern && !new RegExp(schema.pattern).test(value)))) return false;
  if (Array.isArray(value) && (value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? Infinity) ||
      (schema.items && value.some(item => !conforms(schema.items, item))))) return false;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (schema.required?.some(key => !Object.hasOwn(value, key))) return false;
    if (schema.additionalProperties === false && Object.keys(value).some(key => !Object.hasOwn(schema.properties ?? {}, key))) return false;
    for (const [key, child] of Object.entries(schema.properties ?? {})) if (Object.hasOwn(value, key) && !conforms(child, value[key])) return false;
  }
  if (schema.anyOf && !schema.anyOf.some(child => conforms(child, value))) return false;
  if (schema.allOf && !schema.allOf.every(child => conforms(child, value))) return false;
  if (schema.if && conforms(schema.if, value) && schema.then && !conforms(schema.then, value)) return false;
  if (schema.not && conforms(schema.not, value)) return false;
  return true;
}
const schemas = Object.fromEntries(['registry', 'settings', 'record', 'tombstones', 'report'].map(name => {
  const filename = name === 'report' ? 'task-report.schema.json' : `memory-${name}.schema.json`;
  const schema = JSON.parse(fs.readFileSync(new URL(`../schemas/${filename}`, import.meta.url), 'utf8'));
  validateSchema(schema);
  return [name, schema];
}));
export function assertMemorySchema(name, value) {
  if (!schemas[name] || !conforms(schemas[name], value)) throw new Error(`Invalid or unsupported memory ${name} schema`);
  return value;
}

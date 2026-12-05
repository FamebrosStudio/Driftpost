// The provider's schema is guidance, not validation. Check arguments before
// staging confirmations or invoking a tool; the HTTP endpoint rechecks ownership.
export function validateAssistantToolArguments(schema, value, path = 'arguments') {
  if (!schema) return;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const matches = (type) => type === undefined
    || type === 'object' && value !== null && typeof value === 'object' && !Array.isArray(value)
    || type === 'array' && Array.isArray(value)
    || type === 'string' && typeof value === 'string'
    || type === 'boolean' && typeof value === 'boolean'
    || type === 'number' && typeof value === 'number' && Number.isFinite(value)
    || type === 'integer' && Number.isInteger(value)
    || type === 'null' && value === null;
  if (!types.some(matches)) throw new Error(`${path} has an invalid type.`);
  if (schema.enum && !schema.enum.includes(value)) throw new Error(`${path} is not a supported option.`);
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) throw new Error(`${path} is too short.`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) throw new Error(`${path} is too long.`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum || schema.maximum !== undefined && value > schema.maximum
      || typeof schema.exclusiveMinimum === 'number' && value <= schema.exclusiveMinimum) throw new Error(`${path} is outside the supported range.`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems || schema.maxItems !== undefined && value.length > schema.maxItems) throw new Error(`${path} has an invalid item count.`);
    value.forEach((item, index) => validateAssistantToolArguments(schema.items, item, `${path}[${index}]`));
  } else if (value && typeof value === 'object') {
    for (const required of schema.required || []) {
      if (!Object.hasOwn(value, required)) throw new Error(`${path}.${required} is required.`);
    }
    for (const [key, item] of Object.entries(value)) {
      if (schema.additionalProperties === false && !Object.hasOwn(schema.properties || {}, key)) throw new Error(`${path}.${key} is not supported.`);
      validateAssistantToolArguments(schema.properties?.[key], item, `${path}.${key}`);
    }
  }
}

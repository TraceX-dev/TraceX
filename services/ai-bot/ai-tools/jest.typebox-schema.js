function check (schema, value) {
  if (schema?.optional === true && value === undefined) {
    return true
  }

  if (schema?.anyOf !== undefined) {
    return schema.anyOf.some((inner) => check(inner, value))
  }

  if (schema?.type === 'array') {
    return Array.isArray(value) && value.every((item) => check(schema.items, item))
  }

  if (schema?.type === 'boolean') {
    return typeof value === 'boolean'
  }

  if (schema?.type === 'null') {
    return value === null
  }

  if (schema?.type === 'number' || schema?.type === 'integer') {
    if (typeof value !== 'number') {
      return false
    }
    if (schema?.type === 'integer' && !Number.isInteger(value)) {
      return false
    }
    if (schema.minimum !== undefined && value < schema.minimum) {
      return false
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      return false
    }
    return true
  }

  if (schema?.type === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return false
    }

    const required = schema.required ?? []
    if (!required.every((key) => Object.prototype.hasOwnProperty.call(value, key))) {
      return false
    }
    const properties = schema.properties ?? {}
    if (!Object.entries(properties).every(([key, propertySchema]) => check(propertySchema, value[key]))) {
      return false
    }
    const extraKeys = Object.keys(value).filter((key) => !(key in properties))
    if (schema.additionalProperties === false && extraKeys.length > 0) {
      return false
    }
    if (typeof schema.additionalProperties === 'object' && schema.additionalProperties !== null) {
      if (!extraKeys.every((key) => check(schema.additionalProperties, value[key]))) {
        return false
      }
    }
    return true
  }

  if (schema?.type === 'string') {
    if (typeof value !== 'string') {
      return false
    }
    if (schema.enum !== undefined && !schema.enum.includes(value)) {
      return false
    }
    return true
  }

  return true
}

function errors (schema, value) {
  if (check(schema, value)) {
    return []
  }

  return [
    {
      keyword: 'type',
      schemaPath: '#',
      instancePath: '',
      params: { type: schema?.type ?? 'unknown' },
      message: 'invalid value'
    }
  ]
}

const Schema = {
  Compile (schema) {
    return {
      Check: (value) => check(schema, value),
      Errors: (value) => {
        const validationErrors = errors(schema, value)
        return [validationErrors.length === 0, validationErrors]
      }
    }
  }
}

module.exports = Schema
module.exports.default = Schema

/**
 * Minimal local `defineTool`.
 *
 * A linked bundle outside the DSH package tree cannot resolve
 * `@deepseek-ai/dsh-tools`, so this helper emits the same registry-ready shape
 * from the small DSL used by Super DSH. Raw JSON Schemas are passed through;
 * only the author-facing parameter specs are compiled.
 */

function propertySchema(spec) {
  if (!spec || typeof spec !== 'object') return { type: 'string' }
  const schema = {}
  if (spec.type) schema.type = spec.type
  if (spec.description) schema.description = spec.description
  if (spec.enum) schema.enum = spec.enum
  if (spec.type === 'array') {
    schema.items = propertySchema(spec.items ?? { type: 'string' })
  }
  if (spec.type === 'object') {
    if (spec.additionalProperties !== undefined) schema.additionalProperties = spec.additionalProperties
    if (spec.properties) schema.properties = compileParameters(spec.properties).properties
  }
  return schema
}

function jsonSafe(value) {
  if (value === undefined) return null
  try {
    return JSON.parse(JSON.stringify(value))
  } catch (error) {
    return { ok: false, error: `tool result is not lossless JSON: ${String(error?.message ?? error)}` }
  }
}

function compileParameters(spec) {
  const properties = {}
  const required = []
  for (const [name, value] of Object.entries(spec ?? {})) {
    properties[name] = propertySchema(value)
    if (value?.required === true) required.push(name)
  }
  return { properties, required }
}

export function defineTool(options) {
  if (!options || typeof options !== 'object') throw new TypeError('defineTool expects an options object')
  if (typeof options.name !== 'string' || options.name.length === 0) throw new TypeError('tool name is required')
  const compiled = compileParameters(options.parameters)
  const parameters = {
    type: 'object',
    properties: compiled.properties,
    ...(compiled.required.length > 0 ? { required: compiled.required } : {}),
  }
  const outputSchema = options.output?.schema ?? { type: 'object', additionalProperties: true }
  const render = options.output?.render ?? ((_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }])
  const definition = {
    name: options.name,
    description: options.description,
    parameters,
    output: { schema: outputSchema, render },
    async execute(args, exec) {
      return jsonSafe(await options.execute(args, exec))
    },
  }
  if (options.timeoutMs !== undefined) {
    if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) throw new Error(`defineTool(${options.name}): timeoutMs must be a positive finite number`)
    definition.timeoutMs = options.timeoutMs
  }
  if (options.deferLoading === true) definition.deferLoading = true
  return definition
}

/**
 * A dictionary without a prototype: user texts are its keys, and a text such as "constructor",
 * "toString" or "__proto__" must be an ordinary entry, never an inherited property.
 */
export function dictionary(from: unknown): Record<string, string> {
  const out = Object.create(null) as Record<string, string>
  if (from && typeof from === 'object' && !Array.isArray(from))
    for (const [k, v] of Object.entries(from)) if (typeof v === 'string') out[k] = v
  return out
}

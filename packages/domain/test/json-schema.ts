export interface Schema {
  [keyword: string]: unknown;
}

const annotations = new Set(["$schema", "title", "description", "definitions"]);

/**
 * Evaluates just the draft-07 keywords used in schemas/. An unhandled keyword
 * throws, so a schema cannot gain a rule that the agreement test ignores.
 */
export function matches(schema: Schema, value: unknown, root: Schema = schema): boolean {
  const isObject = typeof value === "object" && value !== null && !Array.isArray(value);
  return Object.entries(schema).every(([keyword, arg]) => {
    if (annotations.has(keyword)) return true;
    const n = arg as number;
    switch (keyword) {
      case "$ref": {
        const name = /^#\/definitions\/(\w+)$/.exec(arg as string)![1]!;
        return matches((root["definitions"] as Record<string, Schema>)[name]!, value, root);
      }
      case "type":
        switch (arg) {
          case "object":
            return isObject;
          case "array":
            return Array.isArray(value);
          case "integer":
            return Number.isInteger(value);
          case "number":
          case "string":
          case "boolean":
            return typeof value === arg;
        }
        break;
      case "const":
        return value === arg;
      case "enum":
        return (arg as unknown[]).includes(value);
      case "minimum":
        return typeof value !== "number" || value >= n;
      case "maximum":
        return typeof value !== "number" || value <= n;
      case "exclusiveMinimum":
        return typeof value !== "number" || value > n;
      case "minLength":
        return typeof value !== "string" || [...value].length >= n;
      case "maxLength":
        return typeof value !== "string" || [...value].length <= n;
      case "pattern":
        return typeof value !== "string" || new RegExp(arg as string, "u").test(value);
      case "maxItems":
        return !Array.isArray(value) || value.length <= n;
      case "items":
        return !Array.isArray(value) || value.every((v) => matches(arg as Schema, v, root));
      case "required":
        return !isObject || (arg as string[]).every((key) => Object.hasOwn(value, key));
      case "properties":
        return (
          !isObject ||
          Object.entries(arg as Record<string, Schema>).every(
            ([key, sub]) =>
              !Object.hasOwn(value, key) ||
              matches(sub, (value as Record<string, unknown>)[key], root),
          )
        );
      case "additionalProperties":
        if (arg !== false) break;
        return (
          !isObject ||
          Object.keys(value).every((key) => Object.hasOwn(schema["properties"] as object, key))
        );
    }
    throw new Error(`unsupported schema keyword ${keyword}: ${JSON.stringify(arg)}`);
  });
}

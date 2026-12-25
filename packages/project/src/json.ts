/**
 * Deterministic JSON: sorted keys, two-space indent, trailing newline.
 * Unlike JSON.stringify it keeps -0, so raw samples survive bit for bit.
 * Input must already be validated plain data.
 */
export function canonicalJson(value: unknown): string {
  return `${write(value, "")}\n`;
}

function write(value: unknown, indent: string): string {
  if (Object.is(value, -0)) return "-0";
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  const inner = `${indent}  `;
  const isArray = Array.isArray(value);
  const parts = isArray
    ? value.map((item) => write(item, inner))
    : Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => `${JSON.stringify(key)}: ${write(item, inner)}`);
  const [open, close] = isArray ? "[]" : "{}";
  if (parts.length === 0) return `${open}${close}`;
  // Leaf records (points, samples) stay on one line: smaller, and readable in a diff.
  const isLeaf = Object.values(value).every((v) => typeof v !== "object" || v === null);
  return isLeaf
    ? `${open}${parts.join(", ")}${close}`
    : `${open}\n${inner}${parts.join(`,\n${inner}`)}\n${indent}${close}`;
}

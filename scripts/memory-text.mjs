// Keep the code-unit limit without returning a partial Unicode code point.
export function truncateMemoryText(value, limit) {
  return value.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, '').toWellFormed();
}

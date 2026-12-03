// Values are data, never shell commands. Only quote and backslash are escaped.
export function parseProviderEnv(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)="((?:[^"\\]|\\.)*)"$/);
    if (match) values[match[1]] = match[2].replace(/\\([\\"])/g, '$1');
  }
  return values;
}

export function serializeProviderEnv(values) {
  return Object.entries(values).map(([key, value]) => {
    if (!/^[A-Z0-9_]+$/.test(key) || /[\r\n]/.test(value)) throw new Error('Invalid provider setting');
    return `${key}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }).join('\n') + '\n';
}

/** Settings templates (.env.example and similar): the names they list, also those that are commented out. */
export interface TemplateSetting {
  name: string;
  line: number;
}

export function readSettingsTemplate(text: string): TemplateSetting[] {
  const found = new Map<string, number>();
  text.split(/\r?\n/).forEach((raw, i) => {
    const active = /^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*=/.exec(raw)?.[1];
    // in a comment only capital names count: "# PORT=3210" is a setting, "# mode = fast" may be a sentence
    const name = active ?? /^\s*#+\s*(?:export\s+)?([A-Z][A-Z0-9_]{2,})=/.exec(raw)?.[1];
    if (name && !found.has(name)) found.set(name, i + 1);
  });
  return [...found].map(([name, line]) => ({ name, line }));
}

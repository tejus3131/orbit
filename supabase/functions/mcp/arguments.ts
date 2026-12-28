// The advertised inputSchema, held to (#353). An op reads the arguments it
// knows: a missing one became null and a misspelled one was ignored, so the
// agent got an answer to a question it had not asked. Say what is wrong
// instead. Ids, access and state stay the database's to check.

type Prop = {
  type?: string;
  maxLength?: number;
  pattern?: string;
  enum?: unknown[];
  items?: Prop;
  properties?: Record<string, Prop>;
  additionalProperties?: boolean;
};

function valueProblem(key: string, prop: Prop, value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (prop.type === 'array' && !Array.isArray(value)) return `${key} must be a list`;
  if (Array.isArray(value)) {
    if (!prop.items) return null;
    for (const entry of value) {
      const problem = valueProblem(key, prop.items, entry);
      if (problem) return problem;
    }
    return null;
  }
  // A closed object: a misspelled field inside it would be ignored too.
  if (prop.type === 'object' && prop.additionalProperties === false) {
    return typeof value === 'object'
      ? argumentProblem(prop, value as Record<string, unknown>)
      : `${key} must be an object`;
  }
  if (prop.enum && !prop.enum.includes(value)) {
    return `${key} must be one of ${prop.enum.filter((v) => v !== '').join(', ')}`;
  }
  // Code points, as JSON Schema's maxLength and Postgres count them:
  // `.length` would refuse a short run of emoji.
  if (prop.maxLength !== undefined && typeof value === 'string' && [...value].length > prop.maxLength) {
    return `${key} is over the ${prop.maxLength}-character limit`;
  }
  if (prop.pattern && !(typeof value === 'string' && new RegExp(prop.pattern).test(value))) {
    return `${key} is not in the expected format (${prop.pattern})`;
  }
  return null;
}

/** A client that connected before a tool gained a list argument sends the list
 *  as text, because it has no type for it. Read it as the list it is: an op
 *  that found text there used to do its work without it. */
export function readLists(
  schema: Record<string, unknown>,
  args: Record<string, unknown>,
): Record<string, unknown> {
  const properties = (schema.properties ?? {}) as Record<string, Prop>;
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) => {
      if (properties[key]?.type !== 'array' || typeof value !== 'string') return [key, value];
      try {
        const list: unknown = JSON.parse(value);
        return [key, Array.isArray(list) ? list : value];
      } catch {
        return [key, value];
      }
    }),
  );
}

/** What is wrong with the arguments, or null. */
export function argumentProblem(
  schema: Record<string, unknown>,
  args: Record<string, unknown>,
): string | null {
  const properties = (schema.properties ?? {}) as Record<string, Prop>;
  for (const key of (schema.required ?? []) as string[]) {
    if (args[key] === undefined || args[key] === null) return `${key} is required`;
  }
  for (const [key, value] of Object.entries(args)) {
    const prop = properties[key];
    if (!prop) {
      const known = Object.keys(properties);
      return `unknown argument ${JSON.stringify(key.slice(0, 40))}: ${known.length > 0 ? `this tool takes ${known.join(', ')}` : 'this tool takes none'}`;
    }
    const problem = valueProblem(key, prop, value);
    if (problem) return problem;
  }
  return null;
}

// The MCP edge function's structured logger (card #122): the same one
// JSON line per failure the web server emits (src/server/logger.ts) —
// local, because this bundle cannot import src/ (same rule as
// brand.json). The fields the failure log is grepped by: level, request
// id, tool name, error code. Never a message body: tool args, tool
// results and the DB error's DETAIL text all carry user content, so
// only the ORB_ catalogue handle (or the sanitized error name) travels.
export type McpLogLevel = 'info' | 'warn' | 'error';

export type McpLogLine = {
  /** The per-request id — echoed on the response as X-Request-Id. */
  request_id?: string | null;
  /** The MCP tool name when the failure is inside tools/call, else
   *  null (a dispatch-level throw never reached the tool). */
  tool?: string | null;
  /** The catalogue handle for a catalogue raise, else the error's
   *  sanitized name — never the message. */
  code?: string | null;
  /** Allowlisted extra context for THIS call site. Free text a caller
   *  has not vetted does not belong here. */
  fields?: Record<string, unknown>;
};

/** Emit one structured line. Supabase captures edge-function console
 *  output into the project's logs; JSON keeps every field greppable. */
export function mcpLog(level: McpLogLevel, line: McpLogLine): void {
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    request_id: line.request_id ?? null,
    route: 'mcp',
    tool: line.tool ?? null,
    code: line.code ?? null,
    ...line.fields,
  });
  if (level === 'error') console.error(payload);
  else if (level === 'warn') console.warn(payload);
  else console.log(payload);
}

/** The loggable code for a failure: the catalogue handle when the raise
 *  is one, else the error's name. The message itself never travels —
 *  domain raises carry the human text in DETAIL (see orbErrorText),
 *  and anything else could carry user content. */
export function mcpErrorCodeOf(error: unknown): string {
  const name = error instanceof Error ? error.name : typeof error;
  const message = error instanceof Error ? error.message : '';
  const orb = /^ORB_[A-Z][A-Z_]*$/.exec(message.trim());
  return orb ? orb[0] : name;
}

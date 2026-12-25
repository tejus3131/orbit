// Telemetry: the taxonomy's mcp_tool_call event (docs/runbooks/observability.md).
// POSTs to PostHog's public /capture endpoint with the token owner's
// user UUID as the distinct id; the properties are ids, timings, and
// counts only — never tool args (no user content leaves the server).
// Absent env config (local dev, a project without telemetry) skips the
// capture entirely. A short timeout bounds the latency a tool call can
// inherit, and a capture failure is swallowed — telemetry must never
// fail an agent's op.
const POSTHOG_HOST = Deno.env.get('POSTHOG_HOST');
const POSTHOG_KEY = Deno.env.get('POSTHOG_KEY');
const APP_ENV = Deno.env.get('APP_ENV') ?? 'local';

export async function captureToolCall(input: {
  tool: string;
  op: string;
  workspaceIds: string[];
  ms: number;
  /** How long the smallest query of the call took: slow together with `ms`
   *  means the whole database was slow, not this tool. */
  lookupMs: number;
  ok: boolean;
  rows: number | null;
  distinctId: string;
}): Promise<void> {
  if (!POSTHOG_HOST || !POSTHOG_KEY) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1000);
  try {
    await fetch(`${POSTHOG_HOST.replace(/\/+$/, '')}/capture/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        api_key: POSTHOG_KEY,
        event: 'mcp_tool_call',
        distinct_id: input.distinctId,
        properties: {
          tool: input.tool,
          op: input.op,
          workspace_id: input.workspaceIds.length === 1 ? input.workspaceIds[0]! : null,
          ms: input.ms,
          lookup_ms: input.lookupMs,
          region: Deno.env.get('SB_REGION') ?? null,
          ok: input.ok,
          rows: input.rows,
          app_environment: APP_ENV,
        },
      }),
      signal: controller.signal,
    });
  } catch {
    // Swallowed by design — see above.
  } finally {
    clearTimeout(timer);
  }
}

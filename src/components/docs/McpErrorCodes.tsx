// The MCP docs' error codes. Render-only; the catalogue comes from
// mcp-reference.ts.
import { PanelBoundary } from '../PanelBoundary';
import { Facts } from '../public/ContentPage';
import { ERROR_CODES } from './mcp-reference';

export function McpErrorCodes() {
  // L5 rule 7 (card #118): the section sits in its own panel boundary.
  return (
    <PanelBoundary name="mcp-error-codes" route="docs">
      <section id="errors">
        <h2>Error codes</h2>
        <p>
          When Orbit refuses something, the error starts with a code:{' '}
          <code>Error: ORB_&lt;CODE&gt; — the specific reason</code>. Decide what to do by the code,
          and read the reason for what happened. An error without a code is unexpected.
        </p>
        <Facts
          rows={ERROR_CODES.map((error) => ({
            name: <code class="text-[0.8125rem]!">{error.code}</code>,
            text: (
              <>
                <p>{error.meaning}</p>
                <p class="text-orb-text-2">
                  <strong>What to do:</strong> {error.action}
                </p>
              </>
            ),
          }))}
        />
        <p>
          Two are easy to mix up. <code>ORB_OUT_OF_SCOPE</code> is the limit of the connection,
          which you can widen. <code>ORB_FORBIDDEN</code> is the limit of your own role, which no
          connection can pass.
        </p>
      </section>
    </PanelBoundary>
  );
}

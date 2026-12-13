/** A typed domain as the server stores it, or null if the server would
 *  drop it (the rule in `mcp_update_workspace`, 0108). */
export function cleanDomain(value: string): string | null {
  const domain = value.trim().toLowerCase().replace(/^@/, '');
  const label = '[a-z0-9]([a-z0-9-]*[a-z0-9])?';
  return domain.length <= 100 && new RegExp(`^${label}(\\.${label})+$`).test(domain)
    ? domain
    : null;
}

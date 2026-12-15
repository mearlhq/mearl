/**
 * Locates elements by visible text (AX name) in the output of CDP `Accessibility.getFullAXTree`.
 * Shared by extension and native-host so the page_click `text` branch does not diverge.
 */

export interface AXTextMatchNode {
  nodeId: string;
  ignored?: boolean;
  role?: { value?: string };
  name?: { value?: string };
  backendDOMNodeId?: number;
}

export interface AXTextMatchOptions {
  text: string;
  /** Restrict by AX role to disambiguate (e.g. "button", "link"). */
  role?: string;
  /** Default true (exact match); false matches by substring. */
  exact?: boolean;
}

export interface AXTextMatchHit {
  backendNodeId: number;
  role: string;
  name: string;
}

export interface AXTextMatchResult {
  hits: AXTextMatchHit[];
}

const DEFAULT_EXACT = true;

export function matchAXNodesByText(
  nodes: AXTextMatchNode[],
  options: AXTextMatchOptions,
): AXTextMatchResult {
  const { text, role, exact = DEFAULT_EXACT } = options;
  if (typeof text !== 'string' || text.length === 0) {
    return { hits: [] };
  }

  const hits: AXTextMatchHit[] = [];
  for (const node of nodes) {
    if (node.ignored) continue;
    if (node.backendDOMNodeId === undefined) continue;
    const name = node.name?.value;
    if (typeof name !== 'string' || name.length === 0) continue;

    const matched = exact ? name === text : name.includes(text);
    if (!matched) continue;

    const nodeRole = node.role?.value ?? '';
    if (role && nodeRole !== role) continue;

    hits.push({
      backendNodeId: node.backendDOMNodeId,
      role: nodeRole,
      name,
    });
  }

  return { hits };
}

/** Formats multiple match candidates as hint lines for the agent. */
export function formatAXTextMatchCandidates(hits: AXTextMatchHit[], limit = 5): string {
  return hits
    .slice(0, limit)
    .map((hit, idx) => {
      const name = hit.name.length > 60 ? `${hit.name.slice(0, 60)}…` : hit.name;
      const role = hit.role || '(no-role)';
      return `  ${idx + 1}. ${role} "${name}"`;
    })
    .join('\n');
}

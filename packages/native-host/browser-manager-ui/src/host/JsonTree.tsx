import { useState, type FC } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

interface JsonTreeProps {
  data: unknown;
  defaultExpandDepth?: number;
}

const JsonNode: FC<{
  label?: string;
  value: unknown;
  depth: number;
  defaultExpandDepth: number;
}> = ({ label, value, depth, defaultExpandDepth }) => {
  const isObject = value !== null && typeof value === 'object';
  const [expanded, setExpanded] = useState(depth < defaultExpandDepth);

  if (!isObject) {
    let valueClass = 'text-text-primary';
    let formatted: string;
    if (typeof value === 'string') {
      valueClass = 'text-json-string';
      formatted = JSON.stringify(value);
    } else if (typeof value === 'number') {
      valueClass = 'text-json-number';
      formatted = String(value);
    } else if (typeof value === 'boolean') {
      valueClass = 'text-json-boolean';
      formatted = String(value);
    } else {
      valueClass = 'text-json-null';
      formatted = String(value);
    }
    return (
      <div className="flex items-start gap-1 leading-4" style={{ paddingLeft: depth * 12 }}>
        {label !== undefined && <span className="shrink-0 text-json-key">{label}:</span>}
        <span className={`${valueClass} break-all whitespace-pre-wrap`}>{formatted}</span>
      </div>
    );
  }

  const isArray = Array.isArray(value);
  const entries = isArray
    ? value.map((item, index) => [String(index), item] as const)
    : Object.entries(value as Record<string, unknown>);
  const openBracket = isArray ? '[' : '{';
  const closeBracket = isArray ? ']' : '}';

  if (entries.length === 0) {
    return (
      <div className="flex items-start gap-1 leading-4" style={{ paddingLeft: depth * 12 }}>
        {label !== undefined && <span className="shrink-0 text-json-key">{label}:</span>}
        <span className="text-text-secondary">
          {openBracket}
          {closeBracket}
        </span>
      </div>
    );
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => setExpanded(prev => !prev)}
        className="flex w-full cursor-pointer items-center gap-0.5 text-left leading-4 hover:bg-bg-hover/60 rounded"
        style={{ paddingLeft: depth * 12 }}
      >
        {expanded ? (
          <ChevronDown className="h-3 w-3 shrink-0 text-text-secondary" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0 text-text-secondary" />
        )}
        {label !== undefined && <span className="text-json-key">{label}:</span>}
        <span className="text-text-secondary">
          {openBracket}
          {!expanded && ` ${entries.length} ${closeBracket}`}
        </span>
      </button>
      {expanded && (
        <>
          {entries.map(([k, v]) => (
            <JsonNode
              key={k}
              label={k}
              value={v}
              depth={depth + 1}
              defaultExpandDepth={defaultExpandDepth}
            />
          ))}
          <div className="leading-4 text-text-secondary" style={{ paddingLeft: depth * 12 + 14 }}>
            {closeBracket}
          </div>
        </>
      )}
    </div>
  );
};

export const JsonTree: FC<JsonTreeProps> = ({ data, defaultExpandDepth = 2 }) => (
  <div className="select-text">
    <JsonNode value={data} depth={0} defaultExpandDepth={defaultExpandDepth} />
  </div>
);

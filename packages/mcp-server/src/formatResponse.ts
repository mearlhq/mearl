import type * as client from '@mearl/client';
import {
  RESPONSE_SIZE_SMALL,
  RESPONSE_SIZE_MEDIUM,
  RESPONSE_SIZE_LARGE,
  RESPONSE_SIZE_MAX,
} from './constants.js';
import { PLUGIN_INVOKE_TOOL_NAME, RUN_CODE_TOOL_NAME } from './toolActions.js';

export type ResponseActionName =
  client.BrowserAction | typeof RUN_CODE_TOOL_NAME | typeof PLUGIN_INVOKE_TOOL_NAME;

/**
 * Analyze response data and collect statistics
 */
function analyzeResponseData(result: any): {
  largestFields?: Array<{ path: string; size: number }>;
  meta?: any;
} {
  const stats: any = {};

  try {
    if (result && typeof result === 'object' && result.meta) {
      stats.meta = result.meta;

      // Analyze the actual data array
      const dataArray = result.requests || result.logs;
      if (Array.isArray(dataArray) && dataArray.length > 0) {
        const sample = dataArray[0];
        const fieldSizes: Array<{ path: string; size: number }> = [];

        for (const [key, value] of Object.entries(sample)) {
          if (value !== null && value !== undefined) {
            const size = JSON.stringify(value).length;
            fieldSizes.push({ path: key, size });
          }
        }

        // Sort by size, take the top 3
        fieldSizes.sort((a, b) => b.size - a.size);
        stats.largestFields = fieldSizes.slice(0, 3);
      }
    }
  } catch {
    // Ignore analysis errors
  }

  return stats;
}

/**
 * Generate optimization hints from the tool name and arguments
 */
function getOptimizationSuggestions(
  toolName: ResponseActionName,
  args: any,
  result: any,
  stats: ReturnType<typeof analyzeResponseData>,
): string[] {
  const suggestions: string[] = [];

  if (toolName === 'get_requests') {
    const count = args.count || 10;
    const hasFields = args.fields && args.fields.length > 0;
    const includeBody = args.includeBody ?? !hasFields;
    const keysOnly = args.keysOnly === true;

    // Top suggestion: use field extraction
    if (!keysOnly && !hasFields && includeBody) {
      suggestions.push('Use "keysOnly: true" to preview data structure first');
      suggestions.push('Use "fields: [...]" to extract only needed fields');

      // Recommend fields based on the actual data
      if (stats.largestFields && stats.largestFields.length > 0) {
        const fieldNames = stats.largestFields
          .filter(f => !['responseBody', 'postData'].includes(f.path))
          .map(f => f.path);
        if (fieldNames.length > 0) {
          suggestions.push(`Example: { fields: ["${fieldNames[0]}", "apiName", "status"] }`);
        }
      }
    }

    // Body-related suggestions
    if (includeBody) {
      const hasLargeBody = stats.largestFields?.some(
        f => ['responseBody', 'postData'].includes(f.path) && f.size > 10000,
      );

      if (hasLargeBody) {
        suggestions.push(
          'Response/request bodies are large - consider setting "includeBody: false"',
        );
        suggestions.push(`Or reduce "maxBodySize" (current: ${args.maxBodySize || 50000} bytes)`);
      }
    }

    // Count suggestions
    if (count > 10) {
      suggestions.push(`Reduce "count" from ${count} to fewer requests`);
    }

    // Filter suggestions
    if (!args.filter) {
      suggestions.push('Add "filter" regex to match specific APIs (e.g., ".*\\.cart\\..*")');
    }

    // Headers suggestions
    if (args.includeHeaders) {
      suggestions.push('Set "includeHeaders: false" to omit headers (often not needed)');
    }
  }

  if (toolName === 'get_logs') {
    const limit = args.limit || 100;
    if (limit > 50) {
      suggestions.push(`Reduce "limit" from ${limit} to fewer logs`);
    }
    if (!args.filter) {
      suggestions.push('Add "filter" to match specific log patterns');
    }
    if (!args.level || args.level === 'all') {
      suggestions.push('Filter by specific "level" (error/warn/info/log)');
    }
  }

  return suggestions;
}

/**
 * Format the response, choosing a strategy and whether to add hints based on size
 */
export function formatResponseWithSizeCheck(
  result: any,
  toolName: ResponseActionName,
  args: any,
): Array<{ type: 'text'; text: string }> {
  // Serialize compactly first to measure size
  const compactStr = JSON.stringify(result);
  const compactSize = Buffer.byteLength(compactStr, 'utf-8');

  // Estimate the formatted size (about 1.7x)
  const estimatedFormattedSize = compactSize * 1.7;

  const sizeKB = Math.round(compactSize / 1024);
  const formattedSizeKB = Math.round(estimatedFormattedSize / 1024);

  // Analyze data characteristics
  const stats = analyzeResponseData(result);

  // Strategy 1: small response (<50KB compact) - pretty-print directly, no preface
  // meta is already in the JSON, so the AI can read it directly
  if (compactSize < RESPONSE_SIZE_SMALL) {
    return [
      {
        type: 'text',
        text: JSON.stringify(result, null, 2),
      },
    ];
  }

  // Strategy 2: medium response (50-200KB compact) - pretty-print + brief hint
  if (compactSize < RESPONSE_SIZE_MEDIUM) {
    const suggestions = getOptimizationSuggestions(toolName, args, result, stats);
    let header = `💡 Response size: ${formattedSizeKB}KB (formatted)`;

    if (suggestions.length > 0) {
      header += `\n\nOptimization suggestions:`;
      header += suggestions.map((s, i) => `\n  ${i + 1}. ${s}`).join('');
    }

    return [
      {
        type: 'text',
        text: `${header}\n\n${'─'.repeat(60)}\n\n${JSON.stringify(result, null, 2)}`,
      },
    ];
  }

  // Strategy 3: large response (200-500KB compact) - compact format + optimization hints
  if (compactSize < RESPONSE_SIZE_LARGE) {
    const suggestions = getOptimizationSuggestions(toolName, args, result, stats);

    let header = `⚠️ Large response: ${sizeKB}KB (compact format to save space)\n`;
    header += `Formatted size would be ~${formattedSizeKB}KB\n`;

    // If meta exists, lift key info into the header
    if (stats.meta) {
      header += `\n📊 Data: ${stats.meta.count} items returned`;
      if (stats.meta.totalMatched > stats.meta.count) {
        header += ` (${stats.meta.totalMatched} matched, ${stats.meta.totalInBuffer} in buffer)`;
      }
    }

    if (stats.largestFields && stats.largestFields.length > 0) {
      header += `\nLargest fields per item:`;
      stats.largestFields.forEach(f => {
        header += `\n  • ${f.path}: ~${Math.round(f.size / 1024)}KB`;
      });
    }

    if (suggestions.length > 0) {
      header += `\n\n🎯 Optimization suggestions:`;
      header += suggestions.map((s, i) => `\n  ${i + 1}. ${s}`).join('');
    }

    return [
      {
        type: 'text',
        text: `${header}\n\n${'─'.repeat(60)}\n\n${compactStr}`,
      },
    ];
  }

  // Strategy 4: very large response (500KB-1MB compact) - compact format + detailed suggestions
  if (compactSize < RESPONSE_SIZE_MAX) {
    const suggestions = getOptimizationSuggestions(toolName, args, result, stats);

    let header = `🚨 Very large response: ${sizeKB}KB\n`;
    header += `This may cause performance issues and exceed context limits.\n`;

    if (stats.meta) {
      header += `\n📊 Data: ${stats.meta.count} items returned`;
      if (stats.meta.totalMatched > stats.meta.count) {
        header += ` (${stats.meta.totalMatched} matched, ${stats.meta.totalInBuffer} in buffer)`;
      }
    }

    if (stats.largestFields && stats.largestFields.length > 0) {
      header += `\nLargest fields per item:`;
      stats.largestFields.forEach(f => {
        header += `\n  • ${f.path}: ~${Math.round(f.size / 1024)}KB`;
      });
    }

    header += `\n\n🎯 STRONGLY RECOMMENDED optimizations:`;
    if (suggestions.length > 0) {
      header += suggestions.map((s, i) => `\n  ${i + 1}. ${s}`).join('');
    } else {
      header += `\n  1. Reduce the amount of data requested`;
      header += `\n  2. Use filtering parameters to narrow results`;
    }

    return [
      {
        type: 'text',
        text: `${header}\n\n${'─'.repeat(60)}\n\n${compactStr}`,
      },
    ];
  }

  // Strategy 5: oversized response (>1MB compact) - return parseable diagnostics
  const suggestions = getOptimizationSuggestions(toolName, args, result, stats);
  const diagnostic = {
    error: {
      code: 'RESPONSE_TOO_LARGE',
      message: 'The result exceeded the MCP response limit. Narrow the request and retry.',
      originalSizeBytes: compactSize,
      limitBytes: RESPONSE_SIZE_MAX,
    },
    ...(result?.session
      ? {
          session: {
            sessionId: result.session.sessionId,
            browserId: result.session.browserId,
            transport: result.session.transport,
            status: result.session.status,
            generation: result.session.generation,
          },
        }
      : {}),
    ...(result?.failedStep !== undefined
      ? {
          failedStep: result.failedStep,
          completedSteps: result.completedSteps,
          totalSteps: result.totalSteps,
          stage: result.stage,
        }
      : {}),
    ...(result?.action
      ? { action: { name: result.action.name, success: result.action.success } }
      : {}),
    ...(toolName === RUN_CODE_TOOL_NAME
      ? {
          success: result.success,
          executionStopped: result.executionStopped,
          mayHaveLateEffects: result.mayHaveLateEffects,
          pendingActions: result.pendingActions,
        }
      : {}),
    meta: stats.meta,
    largestFields: stats.largestFields?.map(field => ({
      ...field,
      percentageOfTotal: Math.round((field.size / compactSize) * 100),
    })),
    suggestions:
      suggestions.length > 0
        ? suggestions
        : [
            'Significantly reduce the data requested',
            'Use "fields" to extract only essential data',
            'Add filters to narrow down results',
          ],
  };

  return [
    {
      type: 'text',
      text: JSON.stringify(diagnostic, null, 2),
    },
  ];
}

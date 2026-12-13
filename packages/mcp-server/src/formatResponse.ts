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
 * 分析响应数据，提供统计信息
 */
function analyzeResponseData(result: any): {
  largestFields?: Array<{ path: string; size: number }>;
  meta?: any;
} {
  const stats: any = {};

  try {
    if (result && typeof result === 'object' && result.meta) {
      stats.meta = result.meta;

      // 分析实际数据数组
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

        // 按大小排序，取前 3 个
        fieldSizes.sort((a, b) => b.size - a.size);
        stats.largestFields = fieldSizes.slice(0, 3);
      }
    }
  } catch {
    // 忽略分析错误
  }

  return stats;
}

/**
 * 根据工具名称和参数生成优化建议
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

    // 最优先建议：使用字段提取
    if (!keysOnly && !hasFields && includeBody) {
      suggestions.push('Use "keysOnly: true" to preview data structure first');
      suggestions.push('Use "fields: [...]" to extract only needed fields');

      // 基于实际数据推荐字段
      if (stats.largestFields && stats.largestFields.length > 0) {
        const fieldNames = stats.largestFields
          .filter(f => !['responseBody', 'postData'].includes(f.path))
          .map(f => f.path);
        if (fieldNames.length > 0) {
          suggestions.push(`Example: { fields: ["${fieldNames[0]}", "apiName", "status"] }`);
        }
      }
    }

    // Body 相关建议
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

    // 数量建议
    if (count > 10) {
      suggestions.push(`Reduce "count" from ${count} to fewer requests`);
    }

    // 过滤建议
    if (!args.filter) {
      suggestions.push('Add "filter" regex to match specific APIs (e.g., ".*\\.cart\\..*")');
    }

    // Headers 建议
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
 * 智能格式化响应，根据大小决定格式化策略和是否添加提示
 */
export function formatResponseWithSizeCheck(
  result: any,
  toolName: ResponseActionName,
  args: any,
): Array<{ type: 'text'; text: string }> {
  // 先序列化为压缩格式测量大小
  const compactStr = JSON.stringify(result);
  const compactSize = Buffer.byteLength(compactStr, 'utf-8');

  // 预估格式化后的大小（约 1.7 倍）
  const estimatedFormattedSize = compactSize * 1.7;

  const sizeKB = Math.round(compactSize / 1024);
  const formattedSizeKB = Math.round(estimatedFormattedSize / 1024);

  // 分析数据特征
  const stats = analyzeResponseData(result);

  // 策略 1: 小响应（<50KB 压缩）- 直接格式化输出，无需前置说明
  // meta 信息已经在 JSON 中，AI 可以直接读取
  if (compactSize < RESPONSE_SIZE_SMALL) {
    return [
      {
        type: 'text',
        text: JSON.stringify(result, null, 2),
      },
    ];
  }

  // 策略 2: 中等响应（50-200KB 压缩）- 格式化 + 简要提示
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

  // 策略 3: 大响应（200-500KB 压缩）- 压缩格式 + 优化提示
  if (compactSize < RESPONSE_SIZE_LARGE) {
    const suggestions = getOptimizationSuggestions(toolName, args, result, stats);

    let header = `⚠️ Large response: ${sizeKB}KB (compact format to save space)\n`;
    header += `Formatted size would be ~${formattedSizeKB}KB\n`;

    // 如果有 meta，提取关键信息到头部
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

  // 策略 4: 超大响应（500KB-1MB 压缩）- 压缩格式 + 详细建议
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

  // 策略 5: 超超大响应（>1MB 压缩）- 返回可解析的诊断信息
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

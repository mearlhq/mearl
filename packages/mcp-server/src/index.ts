#!/usr/bin/env node

/**
 * Mearl MCP Server
 *
 * 提供 MCP 工具让 AI 能够与浏览器交互:
 * - browser_get_requests: 获取历史请求
 * - browser_get_events: 获取已安装埋点能力解析的跟踪事件
 * - browser_get_logs: 获取控制台日志
 * - browser_set_mock: 设置 Mock 数据
 *
 * 命令行参数:
 * - configure / --configure: 运行配置向导
 * - uninstall / --uninstall: 卸载并清理配置
 * - --extension-id=ID: 指定 Chrome Extension ID
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { writeFileSync, appendFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { registerToolHandlers } from './toolHandlers.js';

const require = createRequire(import.meta.url);
const MCP_SERVER_VERSION = (require('../package.json') as { version: string }).version;

// 日志输出到 stderr（不影响 stdio 通信）
const LOG_FILE = join(tmpdir(), 'mearl-mcp-server.log');
const log = (...args: any[]) => {
  const msg = `[${new Date().toISOString()}] [MCP Server] ${args.join(' ')}\n`;
  try {
    appendFileSync(LOG_FILE, msg);
  } catch {
    // Ignore
  }
  console.error('[MCP Server]', ...args);
};

function printCliHelp(): void {
  console.error(`mearl-mcp-server v${MCP_SERVER_VERSION}

Usage:
  mearl-mcp-server                       Start the MCP stdio server
  mearl-mcp-server configure [options]   Configure Native Host and MCP clients
  mearl-mcp-server uninstall [options]   Remove Native Host and MCP client config

Options:
  --extension-id <id>     Extension ID for configure
  --skip-mcp              Skip MCP client configuration
  --get                   Print current configuration
  --global-install        Use the globally installed command
  --managed-by-setup      Suppress global uninstall guidance
  --yes, -y               Run configure or uninstall without prompts
  --non-interactive       Alias for --yes
  --version, -v           Show version
  --help, -h              Show this help`);
}

async function main() {
  const rawArgs = process.argv.slice(2);
  let cliArgs: import('./cliArgs.js').ParsedMcpArgs = { forwardedArgs: [], mode: 'server' };
  if (rawArgs.length > 0) {
    try {
      const { parseMcpArgs } = await import('./cliArgs.js');
      cliArgs = await parseMcpArgs(rawArgs);
    } catch (error) {
      console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
      printCliHelp();
      process.exitCode = 2;
      return;
    }
  }

  if (cliArgs.mode === 'help') {
    printCliHelp();
    return;
  }
  if (cliArgs.mode === 'version') {
    console.log(MCP_SERVER_VERSION);
    return;
  }

  // 如果是配置命令，执行配置脚本并退出
  if (cliArgs.mode === 'configure') {
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = dirname(__filename);
    const configureScript = join(__dirname, 'configure-bin.js');

    const child = spawn(process.execPath, [configureScript, ...cliArgs.forwardedArgs], {
      stdio: 'inherit',
    });

    child.on('exit', code => {
      process.exit(code || 0);
    });

    return;
  }

  // 如果是卸载命令，执行卸载脚本并退出
  if (cliArgs.mode === 'uninstall') {
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = dirname(__filename);
    const uninstallScript = join(__dirname, 'uninstall-bin.js');

    const child = spawn(process.execPath, [uninstallScript, ...cliArgs.forwardedArgs], {
      stdio: 'inherit',
    });

    child.on('exit', code => {
      process.exit(code || 0);
    });

    return;
  }

  // 初始化日志文件
  writeFileSync(LOG_FILE, `=== Mearl MCP Server Started at ${new Date().toISOString()} ===\n`);

  log('Starting Mearl MCP Server...');

  log('MCP Server initialized, will connect to Chrome Extension when tools are called');

  // 创建 MCP Server
  const server = new Server(
    {
      name: 'mearl',
      version: MCP_SERVER_VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
      instructions:
        '取得 tabId 后持续显式复用，默认后台操作。首次进入或导航后取一次 browser_page_snapshot，按 viewport、局部根节点或 query 控制范围；AX 稀疏时才用 dom，每次快照只用本次新 ref。交互默认返回 { action, observation }，先检查 action.success 再核验业务效果；precondition 表示未派发，没有 observation/diagnostics；dispatch-uncertain 表示可能已生效，先检查 action.attempt 与可用观察或最小快照，避免直接重试。delta 优先复用 effects 中的 ref/selector，changed=true 且 effects 为空不表示失败；navigation 的 ready 表示就绪，openedTabs 已提供可操作 tabId。增量缺少下一步目标、ref 失效、需要新滚动视口或 fullSnapshotRecommended 提示时补最小快照，不固定追加 wait/snapshot/screenshot。布局和遮挡用 inspect，视觉任务用 screenshot，结构化工具无法表达时才用最小 page_eval。observe:false 且未开启 diagnostics 时返回裸动作结果，没有 action/observation；仅开启诊断时返回 { action, diagnostics }，诊断不等待 DOM/导航稳定。page_eval 默认返回 { result }。run_actions 只用于无需中间判断的紧密序列，步骤没有内置观察。按用户目标核验终态；建立控制会话后必须在任务完成或退出前使用 session_manage end 收尾；清理整个浏览器的调试状态时使用 browser_manage release。',
    },
  );

  registerToolHandlers(server, log);

  // 使用 stdio 传输层启动服务器
  const transport = new StdioServerTransport();
  await server.connect(transport);

  log('MCP Server started and ready');
}

// 错误处理
process.on('uncaughtException', error => {
  console.error('[MCP Server] Uncaught exception:', error);
  process.exit(1);
});

process.on('unhandledRejection', error => {
  console.error('[MCP Server] Unhandled rejection:', error);
  process.exit(1);
});

// 启动服务器
main().catch(error => {
  console.error('[MCP Server] Failed to start:', error);
  process.exit(1);
});

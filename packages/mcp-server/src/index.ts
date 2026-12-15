#!/usr/bin/env node

/**
 * Mearl MCP Server
 *
 * Provides MCP tools that let AI interact with the browser:
 * - browser_manage / session_manage / browser_tab: browser, session and tab management
 * - browser_page_snapshot / inspect / screenshot / navigate / click / type / interact / wait / eval / media: page perception and actions
 * - browser_diagnostics / browser_intercept / browser_environment / browser_send_request: debugging, mock/rules, environment and proxied requests
 * - browser_run_actions / browser_run_code / plugin_invoke: batch actions, script orchestration and Skill plugin calls
 *
 * Command-line arguments:
 * - configure / --configure: run the configuration wizard
 * - uninstall / --uninstall: uninstall and clean up configuration
 * - --extension-id=ID: specify the Chrome Extension ID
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

// Log to stderr (does not affect stdio communication)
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

  // For the configure command, run the configure script and exit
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

  // For the uninstall command, run the uninstall script and exit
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

  // Initialize the log file
  writeFileSync(LOG_FILE, `=== Mearl MCP Server Started at ${new Date().toISOString()} ===\n`);

  log('Starting Mearl MCP Server...');

  log('MCP Server initialized, will connect to Chrome Extension when tools are called');

  // Create the MCP Server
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
        'Once you have a tabId, keep reusing it explicitly; operate in the background by default. After first entering or navigating, take one browser_page_snapshot, scoping it by viewport, a local root node or query; use dom only when the AX tree is sparse, and use only refs from the latest snapshot. Interactions return { action, observation } by default: check action.success first, then verify the business effect. precondition means nothing was dispatched, with no observation/diagnostics; dispatch-uncertain means the action may have taken effect, so check action.attempt and any available observation or a minimal snapshot before retrying. For delta, prefer reusing ref/selector from effects; changed=true with empty effects is not a failure; navigation ready means the page is ready, and openedTabs already provides usable tabIds. Take a minimal snapshot when the delta lacks the next target, a ref is stale, a new scroll viewport is needed, or fullSnapshotRecommended is hinted; do not always append wait/snapshot/screenshot. Use browser_page_inspect for layout, occlusion and frame lists, browser_page_screenshot for visual tasks, and browser_page_eval when structured tools cannot express the need or to call WebMCP tools. With observe:false and diagnostics off, the bare action result is returned, with no action/observation; with only diagnostics on, { action, diagnostics } is returned and diagnostics do not wait for DOM/navigation to settle. browser_page_eval returns { result } by default. Use browser_run_actions only for tight sequences needing no intermediate judgment; steps have no built-in observation. Verify the final state against the user goal; after establishing a control session, you must call session_manage end before finishing or exiting; to clean up debug state for a whole browser, use browser_manage release.',
    },
  );

  registerToolHandlers(server, log);

  // Start the server over the stdio transport
  const transport = new StdioServerTransport();
  await server.connect(transport);

  log('MCP Server started and ready');
}

// Error handling
process.on('uncaughtException', error => {
  console.error('[MCP Server] Uncaught exception:', error);
  process.exit(1);
});

process.on('unhandledRejection', error => {
  console.error('[MCP Server] Unhandled rejection:', error);
  process.exit(1);
});

// Start the server
main().catch(error => {
  console.error('[MCP Server] Failed to start:', error);
  process.exit(1);
});

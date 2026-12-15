/**
 * mearl-mcp-uninstall - uninstall/cleanup script
 *
 * Usage:
 *   npx @mearl/mcp-server --uninstall
 *   or mearl-mcp-uninstall (if installed globally)
 */

import { existsSync, readFileSync, writeFileSync } from 'fs';
import { platform } from 'os';
import { execFileSync } from 'child_process';
import prompts from 'prompts';
import { Command, CommanderError } from 'commander';
import { MCP_CLIENTS, MCPClientConfig } from './mcp-clients.js';
import { uninstallNativeHost } from '@mearl/native-host';
import { editClientConfig } from './client-config.js';

// Check for a global install
function isGloballyInstalled(): boolean {
  try {
    const cmd = platform() === 'win32' ? 'where' : 'which';
    execFileSync(cmd, ['mearl-mcp-server'], { encoding: 'utf-8', stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

export type MCPConfigCleanupResult = 'removed' | 'not-found' | 'failed';

function removeTomlMCPSection(content: string): string | null {
  const lines = content.split('\n');
  const sectionStart = lines.findIndex(line => line.trim() === '[mcp_servers.mearl]');
  if (sectionStart === -1) return null;

  let sectionEnd = lines.length;
  for (let index = sectionStart + 1; index < lines.length; index += 1) {
    if (lines[index].trim().startsWith('[')) {
      sectionEnd = index;
      break;
    }
  }
  return [...lines.slice(0, sectionStart), ...lines.slice(sectionEnd)].join('\n');
}

// Remove mearl from MCP config files
export function cleanMCPConfig(
  configPath: string,
  clientConfig: MCPClientConfig,
): MCPConfigCleanupResult {
  try {
    if (!existsSync(configPath)) {
      return 'not-found';
    }

    const content = readFileSync(configPath, 'utf-8');
    if (!content.trim()) return 'not-found';
    if (clientConfig.format) {
      const updated = editClientConfig(content, clientConfig.format, false, true);
      if (updated === null) return 'not-found';
      writeFileSync(configPath, updated);
      return 'removed';
    }
    if (clientConfig.useTomlFormat) {
      const updated = removeTomlMCPSection(content);
      if (updated === null) return 'not-found';
      writeFileSync(configPath, updated);
      return 'removed';
    }

    const config = JSON.parse(content);

    const useServersFormat = clientConfig.useServersFormat;
    let hasConfig = false;

    if (useServersFormat) {
      // VS Code format: check servers
      if (config.servers && config.servers['mearl']) {
        delete config.servers['mearl'];
        hasConfig = true;
      }
    } else {
      // Claude Code/Cursor format: check mcpServers
      if (config.mcpServers && config.mcpServers['mearl']) {
        delete config.mcpServers['mearl'];
        hasConfig = true;
      }
    }

    if (!hasConfig) {
      return 'not-found';
    }

    // Write back to file
    writeFileSync(configPath, JSON.stringify(config, null, 2));
    return 'removed';
  } catch (error) {
    console.error(
      `   ⚠️  Failed to clean config (${configPath}): ${error instanceof Error ? error.message : String(error)}`,
    );
    return 'failed';
  }
}

export interface MCPUninstallDependencies {
  cleanConfig?: typeof cleanMCPConfig;
  clients?: Record<string, MCPClientConfig>;
  exists?: typeof existsSync;
  globalInstallationDetected?: () => boolean;
  log?: (message: string) => void;
  logError?: (message: string) => void;
  prompt?: (options: {
    type: 'multiselect';
    name: 'clients';
    message: string;
    choices: Array<{ title: string; value: string }>;
    instructions: boolean;
    hint: string;
  }) => Promise<{ clients?: string[] }>;
  removeNativeHost?: typeof uninstallNativeHost;
}

export interface ParsedUninstallArgs {
  help: boolean;
  managedBySetup: boolean;
  yes: boolean;
}

export function parseUninstallArgs(argv: string[]): ParsedUninstallArgs {
  const program = new Command()
    .name('mearl-mcp-uninstall')
    .helpOption(false)
    .allowExcessArguments(false)
    .exitOverride()
    .configureOutput({ writeErr: () => {}, writeOut: () => {} })
    .option('--managed-by-setup')
    .option('-y, --yes')
    .option('--non-interactive')
    .option('-h, --help');
  try {
    program.parse(['node', 'mearl-mcp-uninstall', ...argv]);
  } catch (error) {
    if (error instanceof CommanderError) {
      throw new Error(error.message.replace(/^error:\s*/i, ''), { cause: error });
    }
    throw error;
  }
  const options = program.opts<{
    help?: boolean;
    managedBySetup?: boolean;
    nonInteractive?: boolean;
    yes?: boolean;
  }>();
  return {
    help: options.help === true,
    managedBySetup: options.managedBySetup === true,
    yes: options.yes === true || options.nonInteractive === true,
  };
}

// Main uninstall function
export async function runUninstall(
  argv: string[] = process.argv.slice(2),
  dependencies: MCPUninstallDependencies = {},
): Promise<boolean> {
  const parsed = parseUninstallArgs(argv);
  const log = dependencies.log ?? (message => console.log(message));
  const logError = dependencies.logError ?? (message => console.error(message));
  const removeNativeHost = dependencies.removeNativeHost ?? uninstallNativeHost;
  const detectGlobalInstallation = dependencies.globalInstallationDetected ?? isGloballyInstalled;
  const fileExists = dependencies.exists ?? existsSync;
  const clients = dependencies.clients ?? MCP_CLIENTS;
  const prompt = dependencies.prompt ?? prompts;
  const cleanConfig = dependencies.cleanConfig ?? cleanMCPConfig;
  if (parsed.help) {
    log(`Usage: mearl-mcp-uninstall [options]

Options:
  --managed-by-setup  Suppress global uninstall guidance
  --yes, -y           Clean every discovered client without prompting
  --non-interactive   Alias for --yes
  --help, -h          Show this help`);
    return true;
  }
  const { managedBySetup, yes } = parsed;

  log('🗑️  Mearl MCP uninstall\n');

  try {
    let completed = true;

    // 1. Clean up Native Messaging Host config
    log('Cleaning up Native Messaging Host...');
    const nativeHostRemoved = await removeNativeHost({ mode: 'mcp', silent: true });
    log(
      nativeHostRemoved
        ? '✅ Native Messaging Host removed'
        : '⚠️  Native Messaging Host cleanup failed',
    );
    completed = nativeHostRemoved;

    // 2. Check global install
    if (!managedBySetup) {
      log('\nChecking npm global install...');
      if (detectGlobalInstallation()) {
        log('⚠️  Please uninstall manually: npm uninstall -g @mearl/mcp-server');
      } else {
        log('✅ No global install detected');
      }
    }

    // 3. Clean up MCP client config
    log('\nCleaning up MCP client config...');

    // Detect which clients have config files
    const availableClients = Object.entries(clients)
      .filter(([_, client]) =>
        (client.cleanupPaths ?? [client.configPath]).some(path => fileExists(path)),
      )
      .map(([key, client]) => ({
        title: client.name,
        value: key,
      }));

    if (availableClients.length === 0) {
      log('No MCP config found');
    } else {
      const selectedClients = yes
        ? availableClients.map(client => client.value)
        : (
            await prompt({
              type: 'multiselect',
              name: 'clients',
              message: 'Select clients to clean up:',
              choices: availableClients,
              instructions: false,
              hint: 'space to select, enter to confirm',
            })
          ).clients;

      if (selectedClients && selectedClients.length > 0) {
        for (const clientKey of selectedClients) {
          const client = clients[clientKey as keyof typeof clients];
          for (const configPath of client.cleanupPaths ?? [client.configPath]) {
            const result = cleanConfig(configPath, client);
            if (result === 'removed') {
              log(`✅ Cleaned up ${client.name}`);
            } else if (result === 'not-found') {
              log(`No ${client.name} config found`);
            } else {
              completed = false;
            }
          }
        }
      } else {
        log('Cancelled');
      }
    }

    if (completed) {
      log('\n✅ Uninstall complete!');
    } else {
      logError('\n❌ Uninstall incomplete, please check the errors above');
    }
    return completed;
  } catch (error: unknown) {
    logError(`\n❌ Uninstall failed: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  try {
    return (await runUninstall(argv)) ? 0 : 1;
  } catch (error) {
    console.error(`Uninstall failed: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
}

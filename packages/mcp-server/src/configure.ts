/**
 * mearl-mcp-configure - Configure the Native Messaging Host and MCP clients
 *
 * Usage:
 *   mearl-mcp-configure                              # interactive (asks whether to use a custom Extension ID)
 *   mearl-mcp-configure --extension-id=YOUR_ID       # specify a custom Extension ID directly
 *   mearl-mcp-configure --yes                        # configure all detected clients without prompting
 *   mearl-mcp-configure --skip-mcp                   # skip MCP configuration
 *   mearl-mcp-configure --get                        # show current configuration
 */

import { installNativeHost, resolveHostDir } from '@mearl/native-host';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { dirname, join } from 'node:path';
import { HOST_NAME, DEFAULT_EXTENSION_ID } from './constants.js';
import prompts from 'prompts';
import { Command, CommanderError } from 'commander';
import { editClientConfig } from './client-config.js';
import {
  MCP_CLIENTS,
  getMCPServerConfig,
  MCPClientConfig,
  isNpxMode,
  isClientInstalled,
} from './mcp-clients.js';

// Log output
const log = (...args: any[]) => {
  console.log('[Configure]', ...args);
};

export interface ConfigureArgs {
  extensionId?: string;
  extraExtensionIds?: string[];
  get: boolean;
  globalInstall: boolean;
  help: boolean;
  skipMcp: boolean;
  yes: boolean;
}

class ConfigureUsageError extends Error {
  override name = 'ConfigureUsageError';
}

export function parseConfigureArgs(args: string[] = process.argv.slice(2)): ConfigureArgs {
  const program = new Command()
    .name('mearl-mcp-configure')
    .helpOption(false)
    .allowExcessArguments(false)
    .exitOverride()
    .configureOutput({ writeErr: () => {}, writeOut: () => {} })
    .option('--extension-id <id>')
    .option('--extra-extension-id <id>', '', (value: string, prev: string[] = []) => [
      ...prev,
      value,
    ])
    .option('--id <id>')
    .option('--skip-mcp')
    .option('--get')
    .option('--global-install')
    .option('-y, --yes')
    .option('--non-interactive')
    .option('-h, --help');
  try {
    program.parse(['node', 'mearl-mcp-configure', ...args]);
  } catch (error) {
    if (error instanceof CommanderError) {
      throw new ConfigureUsageError(error.message.replace(/^error:\s*/i, ''), { cause: error });
    }
    throw error;
  }
  const options = program.opts<{
    extensionId?: string;
    extraExtensionIds?: string[];
    get?: boolean;
    globalInstall?: boolean;
    help?: boolean;
    id?: string;
    nonInteractive?: boolean;
    skipMcp?: boolean;
    yes?: boolean;
  }>();
  if (options.extensionId && options.id && options.extensionId !== options.id) {
    throw new ConfigureUsageError('--extension-id and --id cannot specify different values');
  }
  return {
    extensionId: options.extensionId ?? options.id,
    ...(options.extraExtensionIds?.length ? { extraExtensionIds: options.extraExtensionIds } : {}),
    get: options.get === true,
    globalInstall: options.globalInstall === true,
    help: options.help === true,
    skipMcp: options.skipMcp === true,
    yes: options.yes === true || options.nonInteractive === true,
  };
}

function printConfigureHelp(): void {
  console.log(`Usage: mearl-mcp-configure [options]

Options:
  --extension-id <id>  Configure a custom extension ID
  --skip-mcp           Skip MCP client configuration
  --get                Print current configuration
  --global-install     Use the globally installed command
  --yes, -y            Configure detected clients without prompts
  --non-interactive    Alias for --yes
  --help, -h           Show this help`);
}

// Replace or append the mcp_servers.xxx section in TOML
function replaceTOMLSection(
  content: string,
  serverName: string,
  newSectionLines: string[],
): string {
  const header = `[mcp_servers.${serverName}]`;
  const lines = content.split('\n');

  let sectionStart = -1;
  let sectionEnd = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === header) {
      sectionStart = i;
    } else if (sectionStart !== -1 && i > sectionStart && trimmed.startsWith('[')) {
      sectionEnd = i;
      break;
    }
  }

  if (sectionStart === -1) {
    const separator = content.length === 0 || content.endsWith('\n') ? '\n' : '\n\n';
    return content + separator + newSectionLines.join('\n') + '\n';
  }

  const before = lines.slice(0, sectionStart);
  const after = lines.slice(sectionEnd);
  return [...before, ...newSectionLines, '', ...after].join('\n');
}

// Add or update the Codex TOML config
function updateTomlMCPConfig(configPath: string, useNpx: boolean): boolean {
  try {
    const dir = dirname(configPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }

    let content = '';
    if (existsSync(configPath)) {
      content = readFileSync(configPath, 'utf-8');
    }

    const sectionLines = ['[mcp_servers.mearl]', 'type = "stdio"'];
    if (useNpx) {
      sectionLines.push('command = "npx"');
      sectionLines.push(`args = ${JSON.stringify(getMCPServerConfig(false, true).args)}`);
    } else {
      sectionLines.push('command = "mearl-mcp-server"');
    }

    content = replaceTOMLSection(content, 'mearl', sectionLines);
    writeFileSync(configPath, content);
    return true;
  } catch (error) {
    console.error(
      `   ❌ Configuration failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  }
}

// Add or update MCP config
export function updateMCPConfig(
  configPath: string,
  clientConfig: MCPClientConfig,
  useNpx: boolean,
): boolean {
  if (clientConfig.useTomlFormat) {
    return updateTomlMCPConfig(configPath, useNpx);
  }
  try {
    if (clientConfig.format) {
      const content = existsSync(configPath) ? readFileSync(configPath, 'utf8') : '';
      const updated = editClientConfig(content, clientConfig.format, useNpx);
      mkdirSync(dirname(configPath), { recursive: true });
      if (updated !== null) writeFileSync(configPath, updated);
      return true;
    }
    // Ensure the directory exists
    const dir = dirname(configPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }

    const useServersFormat = clientConfig.useServersFormat;

    // Read or create the config file
    let config: any;
    if (useServersFormat) {
      // VS Code format
      config = { inputs: [], servers: {} };
      if (existsSync(configPath)) {
        try {
          const content = readFileSync(configPath, 'utf-8');
          config = JSON.parse(content);
          if (!config.servers) {
            config.servers = {};
          }
          if (!config.inputs) {
            config.inputs = [];
          }
        } catch (error) {
          console.error(
            `   ⚠️  Invalid config file format, creating a new one: ${error instanceof Error ? error.message : String(error)}`,
          );
          config = { inputs: [], servers: {} };
        }
      }
      // Add or update the mearl entry
      config.servers['mearl'] = getMCPServerConfig(true, useNpx);
    } else {
      // Claude Code/Cursor format
      config = { mcpServers: {} };
      if (existsSync(configPath)) {
        try {
          const content = readFileSync(configPath, 'utf-8');
          config = JSON.parse(content);
          if (!config.mcpServers) {
            config.mcpServers = {};
          }
        } catch (error) {
          console.error(
            `   ⚠️  Invalid config file format, creating a new one: ${error instanceof Error ? error.message : String(error)}`,
          );
          config = { mcpServers: {} };
        }
      }
      // Add or update the mearl entry
      config.mcpServers['mearl'] = getMCPServerConfig(false, useNpx);
    }

    // Write back to file
    writeFileSync(configPath, JSON.stringify(config, null, 2));
    return true;
  } catch (error) {
    console.error(
      `   ❌ Configuration failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return false;
  }
}
// show current configuration
function showCurrentConfig() {
  console.log('📋 Current Native Messaging configuration\n');

  try {
    const manifestPath = join(resolveHostDir(), `${HOST_NAME}.json`);

    if (!existsSync(manifestPath)) {
      console.log('❌ Config file not found');
      console.log(`   Path: ${manifestPath}`);
      console.log('\n💡 Run "mearl-mcp-configure" to configure\n');
      return;
    }

    const content = readFileSync(manifestPath, 'utf-8');
    const manifest = JSON.parse(content);

    console.log('✅ Config file exists');
    console.log(`📍 Path: ${manifestPath}\n`);
    console.log('📝 Config contents:');
    console.log(`   Name: ${manifest.name}`);
    console.log(`   Path: ${manifest.path}`);
    console.log(`   Type: ${manifest.type}`);

    if (manifest.allowed_origins && manifest.allowed_origins.length > 0) {
      console.log('\n🔑 Allowed extension IDs:');
      manifest.allowed_origins.forEach((origin: string) => {
        const match = origin.match(/chrome-extension:\/\/([^/]+)\//);
        if (match) {
          console.log(`   ${match[1]}`);
        }
      });
    }

    // Check whether the wrapper script exists
    if (existsSync(manifest.path)) {
      console.log('\n✅ Wrapper script exists');
    } else {
      console.log('\n⚠️  Wrapper script missing, reconfiguration required');
    }

    console.log('');
  } catch (error) {
    console.error(
      '❌ Failed to read config:',
      error instanceof Error ? error.message : String(error),
    );
    console.log('\n💡 Run "mearl-mcp-configure" to reconfigure\n');
  }
}

export function shouldUseNpx(
  globalInstall: boolean,
  detectNpxMode: () => boolean = isNpxMode,
): boolean {
  return !globalInstall && detectNpxMode();
}

export async function runConfigure(argv: string[] = process.argv.slice(2)): Promise<void> {
  const { extensionId, extraExtensionIds, get, globalInstall, help, skipMcp, yes } =
    parseConfigureArgs(argv);
  if (help) {
    printConfigureHelp();
    return;
  }

  // If showing config, print and exit
  if (get) {
    showCurrentConfig();
    return;
  }

  console.log('🔧 Mearl MCP configuration\n');

  // Detect npx mode
  const useNpx = shouldUseNpx(globalInstall);
  if (useNpx) {
    log('npx mode detected, generating npx config');
  } else if (globalInstall) {
    log('Using the global mearl-mcp-server command for config');
  }

  // Configure the Native Messaging Host
  console.log('\n📦 Configuring Chrome Native Messaging Host...');

  // Install both host manifests so MCP and Skills integrations can be used at
  // the same time (they share the same Unix socket and handlers).
  const nativeHostInstalled = await installNativeHost({
    mode: 'both',
    extensionId: extensionId || process.env.MEARL_EXTENSION_ID || DEFAULT_EXTENSION_ID,
    extraExtensionIds,
    silent: true,
  });
  if (!nativeHostInstalled) {
    throw new Error('Native Messaging Host configuration failed');
  }

  console.log('✅ Configuration complete\n');

  // Configure MCP clients
  if (skipMcp) {
    console.log('Skipping MCP client configuration\n');
  } else {
    // List all supported clients; detected ones are preselected
    const allClients = Object.entries(MCP_CLIENTS).map(([key, client]) => {
      const selected = isClientInstalled(key);
      return {
        title: selected ? `${client.name} ✓` : client.name,
        value: key,
        selected,
      };
    });
    const detectedClients = allClients.filter(client => client.selected);
    const detectedNames = detectedClients.map(client => client.title);
    let selectedClients: string[] | undefined;

    if (yes) {
      if (detectedClients.length === 0) {
        throw new Error(
          'No configurable MCP client detected; run mearl-mcp-configure interactively to choose',
        );
      }
      selectedClients = detectedClients.map(client => client.value);
      console.log(`\nConfiguring detected clients: ${detectedNames.join(', ')}\n`);
    } else {
      const response = await prompts({
        type: 'confirm',
        name: 'setupMcp',
        message: 'Configure MCP clients?',
        initial: true,
      });

      if (response.setupMcp === undefined) {
        throw new Error('MCP client configuration cancelled');
      }
      if (response.setupMcp) {
        if (detectedNames.length > 0) {
          console.log(`\nDetected: ${detectedNames.join(', ')}\n`);
        } else {
          console.log('\nNo installed clients detected; you can select manually\n');
        }

        const clientResponse = await prompts({
          type: 'multiselect',
          name: 'clients',
          message: 'Select clients to configure:',
          choices: allClients,
          instructions: false,
          hint: 'space to select, enter to confirm',
        });
        selectedClients = clientResponse.clients;
        if (!selectedClients || selectedClients.length === 0) {
          throw new Error('No MCP client selected');
        }
      } else {
        console.log('Skipping MCP client configuration\n');
      }
    }

    if (selectedClients && selectedClients.length > 0) {
      console.log('');
      let configured = true;
      for (const clientKey of selectedClients) {
        const client = MCP_CLIENTS[clientKey as keyof typeof MCP_CLIENTS];
        if (updateMCPConfig(client.configPath, client, useNpx)) {
          console.log(`✅ ${client.name}`);
        } else {
          configured = false;
          console.log(`❌ ${client.name} configuration failed`);
        }
      }
      console.log('');
      if (!configured) {
        throw new Error('Some MCP clients failed to configure');
      }
    }
  }

  console.log('\n✅ All done!');
  console.log('\n💡 Next steps:');
  console.log('   1. Restart your MCP client');
  console.log('   2. Open the page you want to debug');
  console.log('   3. Try in your AI: "Get the last 5 requests"\n');
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  try {
    await runConfigure(argv);
    return 0;
  } catch (error) {
    console.error(
      `Configuration failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return error instanceof ConfigureUsageError ? 2 : 1;
  }
}

/**
 * MCP client config definitions
 */

import { join, dirname, resolve } from 'path';
import { homedir, platform } from 'os';
import { existsSync } from 'fs';
import { OFFICIAL_NPM_REGISTRY } from '@mearl/setup/npm-registry';

export interface MCPClientConfig {
  name: string;
  configPath: string;
  // VS Code uses the servers format; others use mcpServers
  useServersFormat?: boolean;
  // Codex uses TOML
  useTomlFormat?: boolean;
  format?: 'opencode' | 'mcp-servers' | 'dsh';
  cleanupPaths?: string[];
  // Installed if the directory exists; defaults to the directory containing configPath
  detectPaths?: string[];
}

function homePath(value: string | undefined, fallback: string): string {
  const path = value?.trim() || fallback;
  return resolve(path === '~' ? homedir() : path.replace(/^~[/\\]/, `${homedir()}/`));
}

function openCodeConfigPaths(): string[] {
  const dir = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode');
  return ['opencode.json', 'opencode.jsonc'].map(name => join(dir, name));
}

/**
 * Get the cross-platform config file path
 * @param paths per-platform path config
 * @returns full path for the current platform
 */
function getPlatformConfigPath(paths: { win32?: string; darwin?: string; linux?: string }): string {
  const os = platform();
  const basePath = homedir();

  if (os === 'win32' && paths.win32) {
    return join(basePath, paths.win32);
  } else if (os === 'darwin' && paths.darwin) {
    return join(basePath, paths.darwin);
  } else if (paths.linux) {
    return join(basePath, paths.linux);
  }

  // Fallback: use the darwin path as default
  return join(basePath, paths.darwin || paths.linux || paths.win32 || '');
}

export const MCP_CLIENTS: Record<string, MCPClientConfig> = {
  antigravity: {
    name: 'Antigravity',
    get configPath() {
      return join(homedir(), '.gemini', 'config', 'mcp_config.json');
    },
    get detectPaths() {
      const geminiDir = join(homedir(), '.gemini');
      return [join(geminiDir, 'antigravity'), join(geminiDir, 'antigravity-cli')];
    },
    format: 'mcp-servers',
  },
  opencode: {
    name: 'OpenCode',
    get configPath() {
      const [json, jsonc] = openCodeConfigPaths();
      return existsSync(jsonc) ? jsonc : json;
    },
    get cleanupPaths() {
      return openCodeConfigPaths();
    },
    format: 'opencode',
  },
  pi: {
    name: 'Pi',
    get configPath() {
      return join(
        homePath(process.env.PI_CODING_AGENT_DIR, join(homedir(), '.pi', 'agent')),
        'mcp.json',
      );
    },
    format: 'mcp-servers',
  },
  dsh: {
    name: 'DeepSeek Harness',
    get configPath() {
      return join(homePath(process.env.DSH_HOME, join(homedir(), '.dsh')), 'cordis.patch.yml');
    },
    format: 'dsh',
  },
  'vscode-copilot': {
    name: 'VSCode Copilot',
    configPath: getPlatformConfigPath({
      win32: join(process.env.APPDATA || '', 'Code/User/mcp.json'),
      darwin: 'Library/Application Support/Code/User/mcp.json',
      linux: '.config/Code/User/mcp.json',
    }),
    useServersFormat: true,
  },
  'claude-code': {
    name: 'Claude Code',
    configPath: getPlatformConfigPath({
      win32: join(process.env.APPDATA || '', 'Claude Code/mcp_config.json'),
      darwin: '.config/claude-code/mcp_config.json',
      linux: '.config/claude-code/mcp_config.json',
    }),
  },
  cursor: {
    name: 'Cursor',
    configPath: getPlatformConfigPath({
      win32: join(process.env.APPDATA || '', 'Cursor/mcp_config.json'),
      darwin: '.cursor/mcp_config.json',
      linux: '.cursor/mcp_config.json',
    }),
  },
  qoder: {
    name: 'Qoder',
    configPath: getPlatformConfigPath({
      win32: join(process.env.APPDATA || '', 'Qoder/mcp_config.json'),
      darwin: 'Library/Application Support/Qoder/mcp_config.json',
      linux: '.config/qoder/mcp_config.json',
    }),
  },
  codex: {
    name: 'Codex',
    configPath: getPlatformConfigPath({
      win32: '.codex/config.toml',
      darwin: '.codex/config.toml',
      linux: '.codex/config.toml',
    }),
    useTomlFormat: true,
  },
};

// Detect whether running via npx
export function isNpxMode(): boolean {
  // Check the npm_execpath env var
  const execPath = process.env.npm_execpath || '';
  if (execPath.includes('npx')) {
    return true;
  }

  // Check npm_config_user_agent
  const userAgent = process.env.npm_config_user_agent || '';
  if (userAgent.includes('npx')) {
    return true;
  }

  // Check whether process.argv[1] contains _npx
  const argv1 = process.argv[1] || '';
  if (argv1.includes('_npx') || argv1.includes('.npm/_npx')) {
    return true;
  }

  // Check whether npm_command is exec (npx uses npm exec)
  const npmCommand = process.env.npm_command || '';
  if (npmCommand === 'exec') {
    return true;
  }

  return false;
}

// Get the MCP Server config template
export function getMCPServerConfig(useServersFormat?: boolean, useNpx?: boolean): any {
  const npxArgs = [
    '-y',
    `--registry=${OFFICIAL_NPM_REGISTRY}`,
    `--@mearl:registry=${OFFICIAL_NPM_REGISTRY}`,
    '@mearl/mcp-server',
  ];
  if (useServersFormat) {
    // VS Code format
    if (useNpx) {
      return {
        type: 'stdio',
        command: 'npx',
        args: npxArgs,
      };
    }
    return {
      type: 'stdio',
      command: 'mearl-mcp-server',
    };
  }
  // Claude Code/Cursor format
  if (useNpx) {
    return {
      command: 'npx',
      args: npxArgs,
      env: {},
    };
  }
  return {
    command: 'mearl-mcp-server',
    args: [],
    env: {},
  };
}

/**
 * Detect installed MCP clients
 * @returns list of installed client IDs
 */
export function detectInstalledClients(): string[] {
  const installed: string[] = [];

  for (const id of Object.keys(MCP_CLIENTS)) {
    if (isClientInstalled(id)) {
      installed.push(id);
    }
  }

  return installed;
}

/**
 * Detect whether a single MCP client is installed
 * @param clientId client ID
 * @returns whether it is installed
 */
export function isClientInstalled(clientId: string): boolean {
  const config = MCP_CLIENTS[clientId];
  if (!config) {
    return false;
  }

  const paths = config.detectPaths ?? [dirname(config.configPath)];
  return paths.some(path => existsSync(path));
}

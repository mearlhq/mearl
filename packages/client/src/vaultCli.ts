import {
  assertVaultTargetAllowed,
  getVaultSecretMetadata,
  listVaultSecrets,
  removeVaultSecret,
  setVaultSecret,
} from './vault.js';

function printVaultHelp(commandName: string): void {
  console.error(
    [
      'vault',
      '  管理本地加密密钥槽；Agent 在 page_type 中只传 secret 名称，明文不进入模型上下文',
      '',
      '用法：',
      `  ${commandName} vault set <name> [--origin <origin>...] [--app <appId>...] [--description <text>] [--value-stdin | --value-env <VAR>]`,
      `  ${commandName} vault list [--json]`,
      `  ${commandName} vault check <name> [--origin <url>] [--app <appId>]`,
      `  ${commandName} vault remove <name>`,
      '',
      '示例：',
      `  ${commandName} vault set staging_pwd --origin https://staging.example.com`,
      `  ${commandName} vault set corp_pwd --origin https://*.example.com --value-env CORP_PWD`,
      `  ${commandName} page_type --payload '{"tabId":1,"selector":"@e6","secret":"staging_pwd"}'`,
      '',
      '安全说明：',
      '  - 明文默认通过终端隐藏输入读取，或使用 --value-stdin / --value-env 传入',
      '  - 绑定 --origin 或 --app 后，仅允许向匹配域名/应用填充，防止 Prompt Injection 窃取',
      '  - vault list 仅输出元数据，永不回显密钥明文',
    ].join('\n'),
  );
}

async function readSecretFromStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '');
}

async function readSecretInteractively(name: string): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error(
      'No TTY available. Pass the secret via stdin with --value-stdin or an environment variable with --value-env <VAR>.',
    );
  }
  process.stderr.write(`Enter secret value for "${name}" (hidden): `);
  return new Promise<string>((resolve, reject) => {
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const cleanup = () => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\u0003') {
          cleanup();
          process.stderr.write('\n');
          reject(new Error('Aborted.'));
          return;
        }
        if (ch === '\r' || ch === '\n') {
          cleanup();
          process.stderr.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

export async function runVaultCli(args: string[], commandName = 'mearl'): Promise<number> {
  const sub = args[0];
  if (!sub || sub === '--help' || sub === '-h' || sub === 'help') {
    printVaultHelp(commandName);
    return 0;
  }

  try {
    if (sub === 'list' || sub === 'ls') {
      const json = args.includes('--json');
      const entries = listVaultSecrets();
      if (json) {
        process.stdout.write(`${JSON.stringify({ entries }, null, 2)}\n`);
        return 0;
      }
      if (!entries.length) {
        console.log('Vault is empty. Add a secret with `mearl vault set <name>`.');
        return 0;
      }
      for (const entry of entries) {
        const scopes = [
          ...(entry.origins?.map(origin => `origin:${origin}`) ?? []),
          ...(entry.apps?.map(app => `app:${app}`) ?? []),
        ];
        const scopeText = scopes.length ? ` [${scopes.join(', ')}]` : ' [unrestricted]';
        const desc = entry.description ? ` — ${entry.description}` : '';
        console.log(`${entry.name}${scopeText}${desc}`);
      }
      return 0;
    }

    if (sub === 'remove' || sub === 'rm' || sub === 'delete') {
      const name = args[1];
      if (!name || name.startsWith('-')) {
        throw new Error(`Usage: ${commandName} vault remove <name>`);
      }
      const removed = removeVaultSecret(name);
      if (!removed) {
        console.error(`Vault secret "${name}" not found.`);
        return 1;
      }
      process.stdout.write(`${JSON.stringify({ removed: true, name })}\n`);
      return 0;
    }

    if (sub === 'check') {
      const name = args[1];
      if (!name || name.startsWith('-')) {
        throw new Error(
          `Usage: ${commandName} vault check <name> [--origin <url>] [--app <appId>]`,
        );
      }
      let url: string | undefined;
      let appId: string | undefined;
      for (let i = 2; i < args.length; i++) {
        if (args[i] === '--origin' && args[i + 1]) {
          url = args[++i];
        } else if (args[i] === '--app' && args[i + 1]) {
          appId = args[++i];
        } else {
          throw new Error(`Unknown option for vault check: ${args[i]}`);
        }
      }
      const metadata = getVaultSecretMetadata(name);
      if (!metadata) {
        console.error(`Vault secret "${name}" not found.`);
        return 1;
      }
      assertVaultTargetAllowed(metadata, { ...(url ? { url } : {}), ...(appId ? { appId } : {}) });
      process.stdout.write(`${JSON.stringify({ allowed: true, name: metadata.name })}\n`);
      return 0;
    }

    if (sub === 'set') {
      const name = args[1];
      if (!name || name.startsWith('-')) {
        throw new Error(`Usage: ${commandName} vault set <name> [options]`);
      }
      const origins: string[] = [];
      const apps: string[] = [];
      let description: string | undefined;
      let allowNonPassword = false;
      let valueStdin = false;
      let valueEnv: string | undefined;

      for (let i = 2; i < args.length; i++) {
        const arg = args[i]!;
        if (arg === '--origin' && args[i + 1]) {
          origins.push(args[++i]!);
        } else if (arg === '--app' && args[i + 1]) {
          apps.push(args[++i]!);
        } else if (arg === '--description' && args[i + 1]) {
          description = args[++i]!;
        } else if (arg === '--allow-non-password') {
          allowNonPassword = true;
        } else if (arg === '--value-stdin') {
          valueStdin = true;
        } else if (arg === '--value-env' && args[i + 1]) {
          valueEnv = args[++i]!;
        } else {
          throw new Error(`Unknown option for vault set: ${arg}`);
        }
      }

      if (valueStdin && valueEnv) {
        throw new Error('Use either --value-stdin or --value-env, not both.');
      }
      let secretValue: string;
      if (valueEnv) {
        const raw = process.env[valueEnv];
        if (!raw) throw new Error(`Environment variable "${valueEnv}" is unset or empty.`);
        secretValue = raw;
      } else if (valueStdin) {
        secretValue = await readSecretFromStdin();
      } else {
        secretValue = await readSecretInteractively(name);
      }

      const metadata = setVaultSecret(name, secretValue, {
        ...(origins.length ? { origins } : {}),
        ...(apps.length ? { apps } : {}),
        ...(allowNonPassword ? { allowNonPassword: true } : {}),
        ...(description ? { description } : {}),
      });
      process.stdout.write(`${JSON.stringify({ saved: true, entry: metadata }, null, 2)}\n`);
      return 0;
    }

    throw new Error(`Unknown vault subcommand "${sub}". Run \`${commandName} vault --help\`.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

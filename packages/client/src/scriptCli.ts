import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Command } from 'commander';
import { executeScript } from './script.js';

export async function runScriptCli(args: string[], commandName: string): Promise<number> {
  const program = new Command()
    .name(`${commandName} run`)
    .description(
      'Run a Node.js script with the mearl SDK preloaded; supports top-level await, conditions and loops',
    )
    .option('--file <path>', 'Read a JavaScript file; reads stdin when omitted')
    .option(
      '--session <new-or-id>',
      'Create or reuse a control session; --browser is usually unnecessary once you have an ID',
    )
    .option('--browser <id-or-name>', 'Target browser')
    .option('--connector <id-or-name>', 'Restrict to a remote connector')
    .option('--local', 'Use local browsers only')
    .option('--server <url>', 'Override the cloud-server URL')
    .option('--timeout <seconds>', 'Time limit for the whole script (default 60 seconds)', '60')
    .allowExcessArguments(false)
    .exitOverride()
    .addHelpText(
      'after',
      `\nExamples:\n  ${commandName} run --file task.mjs\n  ${commandName} run <<'JS'\n  console.log(await mearl.tabList());\n  JS\n\nThe script has this host's Node.js permissions; load modules with await import().\nInvoke a Skill command: await mearl.invokePlugin('notes', { command: 'search', input: { query: 'project' } }).\nUse console.log(await mearl.help('pageClick')) for shared help and mearl.structure(value) to inspect result shape.\nJS variables are rebuilt on every run; reuse the session and tabId to continue the same browser task.\n`,
    );
  let source: string;
  let options: ReturnType<typeof program.opts>;
  try {
    program.parse(args, { from: 'user' });
    options = program.opts();
    const timeout = Number(options.timeout);
    if (!Number.isFinite(timeout) || timeout <= 0 || timeout * 1000 > 2_147_483_647)
      throw new Error(
        '--timeout must be a number of seconds greater than 0 and within the valid range',
      );
    if (options.local && options.connector)
      throw new Error('--local cannot be used with --connector');
    if (options.file) source = await readFile(resolve(options.file), 'utf8');
    else {
      if (process.stdin.isTTY)
        throw new Error('Provide the script via stdin, or use --file <path>');
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of process.stdin) {
        const buffer = Buffer.from(chunk);
        size += buffer.length;
        if (size > 1024 * 1024) throw new Error('Script must not exceed 1 MiB');
        chunks.push(buffer);
      }
      source = Buffer.concat(chunks).toString('utf8');
    }
    if (!source.trim() || Buffer.byteLength(source) > 1024 * 1024)
      throw new Error('Script must be non-empty JavaScript no larger than 1 MiB');
  } catch (error) {
    if ((error as { code?: string }).code === 'commander.helpDisplayed') return 0;
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  try {
    const result = await executeScript(source, {
      executionTimeoutSec: Number(options.timeout),
      signal: controller.signal,
      source: 'cli',
      ...(options.session ? { session: options.session } : {}),
      ...(options.browser ? { browser: options.browser } : {}),
      ...(options.connector ? { connector: options.connector } : {}),
      ...(options.local ? { local: true } : {}),
      ...(options.server ? { serverUrl: options.server } : {}),
    });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.session) console.error(JSON.stringify({ session: result.session }));
    if (!result.success)
      console.error(
        JSON.stringify({
          error: result.error,
          executionStopped: result.executionStopped,
          mayHaveLateEffects: result.mayHaveLateEffects,
          pendingActions: result.pendingActions,
        }),
      );
    return result.success ? 0 : 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  } finally {
    process.removeListener('SIGINT', abort);
    process.removeListener('SIGTERM', abort);
  }
}

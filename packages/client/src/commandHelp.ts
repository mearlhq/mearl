import { COMMANDS, COMMAND_MAP, type CommandDef } from './commands.js';
import {
  ACTION_TO_SDK_METHOD,
  SDK_METHOD_ACTIONS,
  SDK_OPTIONS_ONLY_METHODS,
} from './sdkMethods.js';
import { listPluginNames } from './plugins/pluginRegistry.js';

const HELPER_HELP: Record<string, string> = {
  invoke:
    'invoke(action, payload?, options?) — call a browser action and return the raw result of a plain action',
  invokePlugin:
    "invokePlugin(name, { command, input }, options?) — call a registered Skill command and return that command's raw result",
  help: 'help(methodOrAction?) / help({ plugin, command? }) — returns the shared command help text; with no arguments, lists the methods; print it with console.log',
  structure:
    'structure(value, { maxDepth=5, maxKeys=50, arraySamples=1, maxNodes=2000 }?) — synchronously returns a bounded structure sample; leaf values are replaced by types, with array samples, circular references, and truncation marked; it cannot prove anything about unsampled content or business semantics',
  saveArtifact:
    'saveArtifact(artifact, absolutePath, options?) — save a browser file artifact and return the save result',
  selectBrowser:
    'selectBrowser({ browser? }, options?) — select the default target; returns { selected }; browser takes an ID or name returned by browserList, and an empty string clears the default target',
};

export function getCommandHelp(target?: string): string {
  if (!target)
    return [
      ...COMMANDS.map(
        (command: CommandDef) =>
          `${ACTION_TO_SDK_METHOD.get(command.name) ?? command.name} (${command.name}) — ${command.summary ?? command.description}`,
      ),
      ...Object.values(HELPER_HELP),
      ...listPluginNames().map(plugin => `Skill ${plugin} — help({ plugin: '${plugin}' })`),
    ].join('\n');
  if (Object.hasOwn(HELPER_HELP, target)) return HELPER_HELP[target];
  const resolved = SDK_METHOD_ACTIONS.get(target) ?? target;
  const action = resolved === 'capture_checkpoint' ? 'tab_checkpoint' : resolved;
  if (action === 'browser_select_browser') return HELPER_HELP.selectBrowser;
  const command = COMMAND_MAP.get(action);
  if (!command) throw new Error(`Unknown command or SDK method: ${target}`);
  return formatCommandHelp('mearl', command);
}

export function formatCommandHelp(commandName: string, command: CommandDef): string {
  const payloadUsage = command.params?.length ? ' [--payload <json> | --payload-file <path>]' : '';
  const lines = [
    `${command.name}`,
    `  ${command.description}`,
    '',
    'Usage:',
    `  ${commandName} ${command.name}${payloadUsage} [common options]`,
    '',
  ];
  const method = ACTION_TO_SDK_METHOD.get(command.name);
  if (method)
    lines.push(
      'SDK:',
      ...(method === 'browserList'
        ? [`  await mearl.${method}(options?)`, `  await mearl.${method}(params, options)`]
        : [
            `  await mearl.${method}(${SDK_OPTIONS_ONLY_METHODS.has(method) ? 'options?' : 'params, options?'})`,
          ]),
      '',
    );
  if (command.params?.length) {
    lines.push('Parameters (--payload JSON fields):');
    for (const parameter of command.params) {
      const required = parameter.required ? 'required' : 'optional';
      lines.push(
        `  ${parameter.name.padEnd(22)}${required.padEnd(10)}${parameter.type.padEnd(28)}  ${parameter.description}`,
      );
      for (const detail of parameter.details ?? []) lines.push(`    ${detail}`);
    }
    lines.push('');
  }
  if (command.name === 'browser_list' || command.name === 'session_list') {
    lines.push(
      'Target scope (as needed):',
      '  --local               list only browsers on this machine',
      '  --connector <id|name> list only browsers of the given remote connector',
      '',
    );
  } else if (command.name === 'browser_manage') {
    lines.push(
      'Host selection (when both local and remote are available):',
      '  --local               launch or attach on this machine',
      '  --connector <id|name> launch or attach on the given remote connector',
      '  --browser <id|name>   launch on the host of the controlling browser, which can also be the Cookie/UA source',
      '',
    );
  }
  if (command.notes?.length) {
    lines.push('Constraints and behavior:', ...command.notes.map(note => `  ${note}`), '');
  }
  if (command.result?.length) {
    lines.push('Result:', ...command.result.map(line => `  ${line}`), '');
  }
  if (command.examples?.length) {
    lines.push('Examples:');
    for (const example of command.examples) lines.push(`  ${commandName} ${example}`);
  }
  lines.push('', `Run ${commandName} --help for common options.`);
  return lines.join('\n');
}

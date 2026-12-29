import { readFileSync } from 'node:fs';
import type { PresetSkillCatalogEntry } from '@mearl/daemon-core/installation';
import { CLIENT_VERSION } from './runtimePaths.js';

/** One catalog drives CLI navigation and the build-time resource copy. */
export const GUIDE_TOPICS = [
  { id: 'core', file: 'core.md', title: 'Core workflow and on-demand navigation' },
  {
    id: 'automation',
    file: 'api-page-automation.md',
    title: 'Controls, files, dialogs and result interpretation',
  },
  {
    id: 'run',
    file: 'scripting.md',
    title: 'SDK, code composition, timeouts and uncertain results',
  },
  {
    id: 'debugging',
    file: 'api-page-debugging.md',
    title: 'Layout, occlusion, iframes and visual verification',
  },
  {
    id: 'environment',
    file: 'api-page-environment.md',
    title: 'Devices, Apps, time zones and cookies',
  },
  {
    id: 'diagnostics',
    file: 'api-request-debugging.md',
    title: 'Requests, logs, tracking events, permissions and mocks',
  },
  {
    id: 'browsers',
    file: 'api-browser-setup.md',
    title: 'Targets, sessions, remote hosts and Providers',
  },
  {
    id: 'cooperation',
    file: 'browser-tool-cooperation.md',
    title: 'Working with other browser tools',
  },
  { id: 'skills', file: 'related-skills.md', title: 'Specialized Skills: usage and installation' },
  {
    id: 'troubleshooting',
    file: 'troubleshooting.md',
    title: 'Install, connection and environment troubleshooting',
  },
] as const;

export function renderGuideLinks(source: string, commandName = 'mearl'): string {
  return source.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (original, label: string, href: string) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) return original;
    const [file, section] = href.replace(/^\.\//, '').split('#');
    const topic = GUIDE_TOPICS.find(topic => topic.file === file);
    if (!topic) throw new Error(`Guide contains a local link that is not bundled: ${href}`);
    return `${label}(\`${commandName} guide ${topic.id}\`${section ? `, section \`${section}\`` : ''})`;
  });
}

function renderPresetSkills(
  setupCommand: string,
  skillCatalog?: Record<string, PresetSkillCatalogEntry>,
  agentDocs?: string,
): string {
  if (!skillCatalog && !agentDocs) return '';
  const lines = ['## Specialized Skills for the current Preset', ''];
  if (skillCatalog) {
    const entries = Object.entries(skillCatalog);
    lines.push('| Use case | Skill | Install source |', '| --- | --- | --- |');
    for (const [name, { description, source, managed }] of entries) {
      const cell = description.replaceAll('\\', '\\\\').replaceAll('|', '\\|');
      const install = managed ? 'Managed by Preset' : source ? `\`${source}\`` : 'See Skill docs';
      lines.push(`| ${cell} | \`${name}\` | ${install} |`);
    }
    lines.push('');
    if (entries.some(([, entry]) => entry.source)) {
      lines.push(
        'Once authorized, install on demand by putting the install source and Skill name from the same row into the command:',
        '',
        '```bash',
        `${setupCommand} plugin install '<source>' --skill <skill-name> --yes`,
        '```',
        '',
      );
    }
    if (entries.some(([, entry]) => entry.managed)) {
      lines.push(
        `If a Preset-managed Skill is missing, check with \`${setupCommand} preset status\`, then retry the sync with \`${setupCommand} preset apply\`.`,
        '',
      );
    }
  }
  if (agentDocs)
    lines.push(`Usage and installation of Skills that are not installed: ${agentDocs}`, '');
  return lines.join('\n') + '\n';
}

function stripHtmlAnchors(source: string): string {
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  return source
    .replace(/^[ \t]*<a\s+id="[^"]+"><\/a>[ \t]*\r?\n?/gm, '')
    .replace(/<a\s+id="[^"]+"><\/a>/g, '')
    .replace(/(?:\r?\n){3,}/g, `${newline}${newline}`);
}

function deduplicateGenericSkills(
  source: string,
  skillCatalog?: Record<string, PresetSkillCatalogEntry>,
): string {
  if (!skillCatalog) return source;
  const presetNames = new Set(Object.keys(skillCatalog));
  if (presetNames.size === 0) return source;
  const genericHeading = source.indexOf('## Generic Skills');
  if (genericHeading === -1) return source;
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const before = source.slice(0, genericHeading);
  const rest = source.slice(genericHeading);
  const nextSectionMatch = rest.slice('## Generic Skills'.length).search(/\r?\n##\s+/);
  const sectionEnd =
    nextSectionMatch === -1 ? rest.length : '## Generic Skills'.length + nextSectionMatch;
  const genericSection = rest
    .slice(0, sectionEnd)
    .split(/\r?\n/)
    .filter(line => {
      const match = line.match(/^\|\s*[^|]+\|\s*`?([a-z0-9][a-z0-9-]*)`?\s*\|$/i);
      return !(match && presetNames.has(match[1]!));
    })
    .join(newline);
  return before + genericSection + rest.slice(sectionEnd);
}

/** Only packaged files are read; unknown IDs never become filesystem paths. */
export async function readGuide(
  id: string,
  commandName = 'mearl',
  version = CLIENT_VERSION,
): Promise<string> {
  const topic = GUIDE_TOPICS.find(topic => topic.id === id);
  if (!topic)
    throw new Error(`Unknown guide topic: ${id}. Run ${commandName} guide --list to see topics.`);
  let source: string;
  try {
    source = readFileSync(new URL(`./guides/${topic.file}`, import.meta.url), 'utf8');
  } catch (error) {
    throw new Error(
      `Guide resource missing from this installation: ${topic.id}. Repair the package through your distribution's install entry point; for parameters, run ${commandName} <action> --help.`,
      { cause: error },
    );
  }
  let management: string | undefined;
  let presetSkills = '';
  const hasSetup = source.includes('{{setup}}');
  if (id === 'skills' || hasSetup) {
    const { readInstallationManagement, setupManagementCommand } =
      await import('@mearl/daemon-core/installation');
    const installed = await readInstallationManagement();
    const command = setupManagementCommand(
      installed.setup ?? { package: '@mearl/setup', version: 'beta' },
    ).replace(/@latest$/, '');
    if (hasSetup) {
      source = source.replaceAll('{{setup}}', command);
      if (id !== 'skills') {
        management = installed.source
          ? `Management entry: ${command}; keeps the preset already selected on this machine.`
          : `First-time install entry: ${command}; no preset is selected on this machine yet.`;
      }
    }
    if (id === 'skills') {
      presetSkills = renderPresetSkills(command, installed.skillCatalog, installed.agentDocs);
      source = deduplicateGenericSkills(source, installed.skillCatalog);
    }
  }
  return [
    `[mearl:guide] CLI ${version} · ${topic.id}`,
    "This guide ships with the CLI; still verify extensions, remote hosts and installed capabilities against the target's actual help.",
    ...(management ? [management] : []),
    '',
    stripHtmlAnchors(
      renderGuideLinks(source.trim(), commandName).replace(
        /^\{\{presetSkills\}\}\r?\n\r?\n/m,
        () => presetSkills,
      ),
    ),
    '',
    `Other topics: ${commandName} guide --list; parameters: ${commandName} <action> --help.`,
    `[mearl:guide] end ${topic.id}`,
  ].join('\n');
}

export async function runGuideCli(
  args: string[],
  commandName = 'mearl',
  version = CLIENT_VERSION,
): Promise<number> {
  const list = () => GUIDE_TOPICS.map(topic => `  ${topic.id.padEnd(18)}${topic.title}`).join('\n');
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    console.log(
      `${commandName} guide — CLI ${version}\n\nUsage: ${commandName} guide [topic]\n      ${commandName} guide --list\n\nReads core by default; read a single topic on demand. Reads local resources only; does not connect to a browser or check for updates.\n\n${list()}`,
    );
    return 0;
  }
  if (args.length === 1 && args[0] === '--list') {
    console.log(`${commandName} guide — CLI ${version}\n${list()}`);
    return 0;
  }
  if (
    args.length > 1 ||
    args[0]?.startsWith('-') ||
    !GUIDE_TOPICS.some(topic => topic.id === (args[0] ?? 'core'))
  ) {
    console.error(
      `Unknown guide topic or option: ${args.join(' ')}. Run ${commandName} guide --list to see topics.`,
    );
    return 2;
  }
  try {
    console.log(await readGuide(args[0] ?? 'core', commandName, version));
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

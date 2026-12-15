import { existsSync, lstatSync, readFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const DISABLED_SKILL_MANIFEST = 'SKILL.md.mearl-disabled';

/** Read the identity fields used by the runtime, including disabled Skills. */
export function readInstalledSkillMetadata(
  directory: string,
): { name?: string; version?: string } | undefined {
  if (
    existsSync(join(directory, 'SKILL.md')) &&
    existsSync(join(directory, DISABLED_SKILL_MANIFEST))
  )
    throw new Error('Conflicting installed Skill manifests');
  const file = skillManifestPath(directory);
  if (!file) return undefined;
  const info = statSync(file);
  if (!info.isFile() || info.size > 1024 * 1024)
    throw new Error('Invalid installed Skill manifest');
  const frontmatter = readFileSync(file, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
  if (!frontmatter) return {};
  const scalar = (key: string) => {
    const lines = frontmatter.split(/\r?\n/).filter(line => line.startsWith(key + ':'));
    if (lines.length !== 1) return undefined;
    return lines[0]
      .match(/^[\w-]+:\s*(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s#"']+))\s*(?:#.*)?$/)
      ?.slice(1)
      .find(value => value !== undefined);
  };
  return { name: scalar('name'), version: scalar('version') };
}

/** The retained manifest is read by the tool runtime but excluded from the agent's SKILL.md discovery. */
export function skillManifestPath(directory: string): string | undefined {
  for (const name of ['SKILL.md', DISABLED_SKILL_MANIFEST]) {
    const file = join(directory, name);
    if (existsSync(file)) return file;
  }
  return undefined;
}

export function getSkillEnabled(directory: string): boolean | undefined {
  const manifest = skillManifestPath(directory);
  return manifest ? manifest === join(directory, 'SKILL.md') : undefined;
}

export function setSkillEnabled(directory: string, enabled: boolean): void {
  const active = join(directory, 'SKILL.md');
  const disabled = join(directory, DISABLED_SKILL_MANIFEST);
  const source = enabled ? disabled : active;
  const destination = enabled ? active : disabled;
  const sourceStatus = lstatSync(source, { throwIfNoEntry: false });
  const destinationStatus = lstatSync(destination, { throwIfNoEntry: false });
  if (sourceStatus && destinationStatus) {
    throw new Error('Skill manifest conflict; check SKILL.md and SKILL.md.mearl-disabled');
  }
  if (!sourceStatus) {
    if (destinationStatus?.isFile()) return;
    throw new Error('Skill manifest not found');
  }
  if (!sourceStatus.isFile()) throw new Error('Skill manifest must be a regular file');
  renameSync(source, destination);
}

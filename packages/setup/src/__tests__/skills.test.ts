import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatUnsupportedSkillNodeError,
  MEARL_SKILL_SOURCE,
  parseGlobalMearlSkillPaths,
  resolveSkillsInvocation,
  runGlobalMearlSkillOperation,
} from '../skills.js';
import type { CommandRunner } from '@mearl/daemon-core';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

it('clears the outer npm exec package selection before running the Skills CLI', () => {
  const environment = {
    PATH: '/usr/bin',
    npm_config_package: '@mearl/setup@3.0.0',
    npm_config_registry: 'https://registry.example.com/',
  };
  const invocation = resolveSkillsInvocation({
    env: environment,
    platform: 'linux',
    processExecPath: '/usr/bin/node',
    existsSync: candidate => candidate === '/usr/bin/npx',
  });

  expect(invocation).toMatchObject({
    command: '/usr/bin/npx',
    argsPrefix: ['-y', '--package=skills', '--', 'skills'],
    env: { PATH: '/usr/bin', npm_config_registry: environment.npm_config_registry },
  });
  expect(invocation?.env).not.toHaveProperty('npm_config_package');
  expect(environment.npm_config_package).toBe('@mearl/setup@3.0.0');
});

it('promotes the running Node directory ahead of earlier PATH entries when resolving npx', () => {
  const invocation = resolveSkillsInvocation({
    env: { PATH: '/nvm/v18/bin:/opt/homebrew/bin:/usr/bin' },
    platform: 'darwin',
    processExecPath: '/opt/homebrew/bin/node',
    existsSync: candidate =>
      candidate === '/opt/homebrew/bin/npx' || candidate === '/nvm/v18/bin/npx',
  });

  expect(invocation?.command).toBe('/opt/homebrew/bin/npx');
  expect(invocation?.env.PATH).toBe('/opt/homebrew/bin:/nvm/v18/bin:/usr/bin');
});

describe('formatUnsupportedSkillNodeError', () => {
  it('replaces a Node 18 stack trace with an actionable upgrade message', () => {
    const detail =
      "SyntaxError: The requested module 'node:zlib' does not provide an export named 'crc32'\nNode.js v18.20.2";
    expect(formatUnsupportedSkillNodeError(detail, '22.23.4')).toBe(
      'Node.js v18.20.2 is unsupported (requires >=20.18.0). Upgrade Node.js and rerun "npx @mearl/setup".',
    );
  });

  it('returns undefined when both reported and runtime Node versions are supported', () => {
    expect(
      formatUnsupportedSkillNodeError('Error: network timeout\nNode.js v22.23.4', '22.23.4'),
    ).toBeUndefined();
  });
});

vi.mock('node:os', async original => {
  const os = await original<typeof import('node:os')>();
  return { ...os, homedir: vi.fn(os.homedir) };
});
let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'mearl-public-skills-'));
  vi.mocked(homedir).mockReturnValue(directory);
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('parseGlobalMearlSkillPaths', () => {
  it('returns unique global mearl paths only', () => {
    expect(
      parseGlobalMearlSkillPaths(
        JSON.stringify([
          { name: 'mearl', scope: 'global', path: '/skills/mearl' },
          { name: 'mearl', scope: 'global', path: '/skills/mearl' },
          { name: 'mearl', scope: 'project', path: '/project/.skills/mearl' },
          { name: 'other', scope: 'global', path: '/skills/other' },
          { name: 'removed', scope: 'global', path: null, status: 'missing' },
        ]),
      ),
    ).toEqual(['/skills/mearl']);
  });

  it('rejects an installed record without a path', () => {
    expect(() =>
      parseGlobalMearlSkillPaths(
        JSON.stringify([{ name: 'mearl', scope: 'global', path: null, status: 'tracked' }]),
      ),
    ).toThrow('Skills returned an invalid skill list');
  });
});

describe('runGlobalMearlSkillOperation', () => {
  it('explains the Node upgrade before launching the default Skills CLI on Node 18', async () => {
    vi.stubGlobal(
      'process',
      Object.create(process, {
        version: { value: 'v18.20.8' },
        versions: { value: { ...process.versions, node: '18.20.8' } },
      }),
    );
    const runCommand = vi.fn();
    const writeLine = vi.fn();
    await expect(
      runGlobalMearlSkillOperation('install', {
        env: { PATH: '/usr/bin' },
        platform: 'linux',
        processExecPath: '/usr/bin/node',
        existsSync: candidate => candidate === '/usr/bin/npx',
        runCommand,
        writeLine,
      }),
    ).resolves.toBe(false);
    expect(runCommand).not.toHaveBeenCalled();
    expect(writeLine).toHaveBeenCalledWith(expect.stringMatching(/v18\.20\.8.*>=20\.18\.0/));
  });

  it('installs and verifies a global skill through the resolved CLI', async () => {
    const runCommand = vi.fn<CommandRunner>(async (_command, args) => ({
      code: 0,
      stdout:
        args[0] === 'list'
          ? JSON.stringify([{ name: 'mearl', scope: 'global', path: '/skills/mearl' }])
          : '',
      stderr: '',
    }));

    await expect(
      runGlobalMearlSkillOperation('install', {
        env: { MEARL_SKILLS_PATH: '/tools/skills', PATH: '' },
        existsSync: candidate => candidate === '/tools/skills',
        runCommand,
        writeLine: vi.fn(),
      }),
    ).resolves.toBe(true);

    expect(runCommand).toHaveBeenNthCalledWith(
      1,
      '/tools/skills',
      ['add', MEARL_SKILL_SOURCE, '--skill', 'mearl', '--global', '--yes'],
      expect.objectContaining({ capture: false }),
    );
    expect(runCommand).toHaveBeenNthCalledWith(
      2,
      '/tools/skills',
      ['list', '--global', '--json'],
      expect.objectContaining({ capture: true }),
    );
  });

  it('reinstalls the tracked global skill from the public source on update', async () => {
    const runCommand = vi.fn<CommandRunner>(async (_command, args) => ({
      code: 0,
      stdout:
        args[0] === 'list'
          ? JSON.stringify([{ name: 'mearl', scope: 'global', path: '/skills/mearl' }])
          : 'Installed 1 skill',
      stderr: 'Installed 1 skill',
    }));

    await expect(
      runGlobalMearlSkillOperation('update', {
        env: { MEARL_SKILLS_PATH: '/tools/skills', PATH: '' },
        existsSync: candidate => candidate === '/tools/skills',
        runCommand,
        writeLine: vi.fn(),
      }),
    ).resolves.toBe(true);

    expect(runCommand).toHaveBeenNthCalledWith(
      2,
      '/tools/skills',
      ['add', MEARL_SKILL_SOURCE, '--skill', 'mearl', '--global', '--yes'],
      expect.objectContaining({ capture: true }),
    );
  });

  it('captures output for a non-interactive setup caller', async () => {
    const runCommand = vi.fn<CommandRunner>(async (_command, args) => ({
      code: 0,
      stdout:
        args[0] === 'list'
          ? JSON.stringify([{ name: 'mearl', scope: 'global', path: '/skills/mearl' }])
          : '',
      stderr: '',
    }));

    await expect(
      runGlobalMearlSkillOperation('install', {
        env: { MEARL_SKILLS_PATH: '/tools/skills', PATH: '' },
        existsSync: candidate => candidate === '/tools/skills',
        runCommand,
        writeLine: vi.fn(),
        yes: true,
      }),
    ).resolves.toBe(true);

    expect(runCommand).toHaveBeenNthCalledWith(
      1,
      '/tools/skills',
      ['add', MEARL_SKILL_SOURCE, '--skill', 'mearl', '--global', '--yes'],
      expect.objectContaining({ capture: true }),
    );
  });

  it('requires a tracked global skill even when installation exits successfully', async () => {
    const runCommand = vi.fn<CommandRunner>(async (_command, args) => ({
      code: 0,
      stdout: args[0] === 'list' ? '[]' : '',
      stderr: '',
    }));
    const writeLine = vi.fn();

    await expect(
      runGlobalMearlSkillOperation('install', {
        env: { MEARL_SKILLS_PATH: '/tools/skills', PATH: '' },
        existsSync: candidate => candidate === '/tools/skills',
        runCommand,
        writeLine,
      }),
    ).resolves.toBe(false);

    expect(writeLine).toHaveBeenCalledWith(
      'Skill: installation finished without a tracked global mearl skill.',
    );
  });
});

it('rejects a Skills update failure even when the CLI exits zero', async () => {
  const runCommand = vi.fn<CommandRunner>(async (_command, args) => ({
    code: 0,
    stderr: '',
    stdout:
      args[0] === 'list'
        ? JSON.stringify([{ name: 'mearl', path: '/skills/mearl', scope: 'global' }])
        : 'Failed to update 1 skill',
  }));
  await expect(
    runGlobalMearlSkillOperation('update', {
      env: { MEARL_SKILLS_PATH: '/tools/skills' },
      existsSync: () => true,
      runCommand,
      writeLine: vi.fn(),
    }),
  ).resolves.toBe(false);
});

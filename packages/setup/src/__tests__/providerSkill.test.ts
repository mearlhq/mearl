import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deleteProviderSkillReceipt,
  readProviderSkillReceipt,
  removeProviderCompanionSkill,
  syncProviderCompanionSkill,
} from '../providerSkill.js';
import type { SkillsCli } from '../skills.js';
import type { TrackedSkillSource } from '../skillSources.js';

const createdProviderIds: string[] = [];
const temporaryDirectories: string[] = [];

function uniqueProviderId(label: string): string {
  const id = `test-provider-skill-${label}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  createdProviderIds.push(id);
  return id;
}

function createFakeSkillsCli(initial: {
  installed?: Array<{ name: string; path: string; scope: 'global' | 'project' }>;
  tracked?: TrackedSkillSource[];
  managedSkills?: SkillsCli['managedSkills'];
  recordTrackedOnAdd?: boolean;
  recordRealpathOnAdd?: boolean;
  readSourcesError?: Error;
  failRemove?: string;
  throwOnAdd?: Error;
}) {
  const installed = [...(initial.installed ?? [])];
  const tracked = [...(initial.tracked ?? [])];
  const calls: string[][] = [];
  const cli: SkillsCli = {
    id: initial.recordTrackedOnAdd === false ? 'external-skills' : 'skills',
    managedSkills: initial.managedSkills ?? {},
    inspectGlobal: vi.fn() as never,
    readGlobalSources: () => {
      if (initial.readSourcesError) throw initial.readSourcesError;
      return [...tracked];
    },
    run: vi.fn(async args => {
      calls.push(args);
      if (args[0] === 'list') {
        return { code: 0, stdout: JSON.stringify(installed), stderr: '' };
      }
      if (args[0] === 'add') {
        if (initial.throwOnAdd) throw initial.throwOnAdd;
        const source = initial.recordRealpathOnAdd ? realpathSync(args[1]!) : args[1]!;
        const skillIndex = args.indexOf('--skill');
        const name = args[skillIndex + 1]!;
        if (!installed.some(item => item.name === name && item.scope === 'global')) {
          installed.push({ name, path: `/home/.agents/skills/${name}`, scope: 'global' });
        }
        if (initial.recordTrackedOnAdd !== false) {
          const existingIndex = tracked.findIndex(item => item.name === name);
          const entry: TrackedSkillSource = {
            name,
            source,
            scope: 'global',
            sourceType: 'local',
            hashKind: 'folder',
          };
          if (existingIndex >= 0) tracked[existingIndex] = entry;
          else tracked.push(entry);
        }
        return { code: 0, stdout: `Installed 1 skill (${name})`, stderr: '' };
      }
      if (args[0] === 'remove') {
        if (initial.failRemove) {
          return { code: 1, stdout: '', stderr: initial.failRemove };
        }
        const name = args[1]!;
        const idx = installed.findIndex(item => item.name === name && item.scope === 'global');
        if (idx >= 0) installed.splice(idx, 1);
        const trackedIdx = tracked.findIndex(item => item.name === name);
        if (trackedIdx >= 0) tracked.splice(trackedIdx, 1);
        return { code: 0, stdout: 'Successfully removed 1 skill(s)', stderr: '' };
      }
      return { code: 1, stdout: '', stderr: `unexpected command: ${args.join(' ')}` };
    }),
  };
  return { cli, calls, installed, tracked };
}

afterEach(() => {
  for (const id of createdProviderIds.splice(0)) deleteProviderSkillReceipt(id);
  for (const dir of temporaryDirectories.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('Provider companion Skill lifecycle', () => {
  it('installs, updates without lockfile entries (external manager), and removes on uninstall', async () => {
    const providerId = uniqueProviderId('external');
    const skillPath = '/global/node_modules/@example/mearl-provider-device/skills/example-router';
    const fake = createFakeSkillsCli({ recordTrackedOnAdd: false });

    const installed = await syncProviderCompanionSkill(
      {
        providerId,
        packageName: '@example/mearl-provider-device',
        nextSkill: { name: 'example-router', path: skillPath },
      },
      { captureSkills: async () => fake.cli },
    );
    expect(installed).toEqual({ status: 'installed', name: 'example-router' });
    expect(readProviderSkillReceipt(providerId)).toEqual({
      providerId,
      packageName: '@example/mearl-provider-device',
      name: 'example-router',
      path: skillPath,
    });
    expect(fake.calls).toContainEqual([
      'add',
      skillPath,
      '--skill',
      'example-router',
      '--global',
      '--yes',
    ]);

    const updated = await syncProviderCompanionSkill(
      {
        providerId,
        packageName: '@example/mearl-provider-device',
        nextSkill: { name: 'example-router', path: skillPath },
        previousSkill: { name: 'example-router', path: skillPath },
      },
      { captureSkills: async () => fake.cli },
    );
    expect(updated).toEqual({ status: 'updated', name: 'example-router' });

    const removed = await removeProviderCompanionSkill(
      { providerId, skill: { name: 'example-router', path: skillPath } },
      { captureSkills: async () => fake.cli },
    );
    expect(removed).toEqual({ status: 'removed', name: 'example-router' });
    expect(readProviderSkillReceipt(providerId)).toBeUndefined();
    expect(fake.installed).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')(
    'tracks canonical realPath across symlinked global store upgrades and uninstall',
    async () => {
      const providerId = uniqueProviderId('symlink');
      const root = mkdtempSync(join(tmpdir(), 'mearl-provider-skill-store-'));
      temporaryDirectories.push(root);
      const v1Dir = join(root, 'store', 'pkg@1.0.0', 'skills', 'example-router');
      const v2Dir = join(root, 'store', 'pkg@2.0.0', 'skills', 'example-router');
      mkdirSync(v1Dir, { recursive: true });
      mkdirSync(v2Dir, { recursive: true });
      writeFileSync(join(v1Dir, 'SKILL.md'), '---\nname: example-router\n---\n');
      writeFileSync(join(v2Dir, 'SKILL.md'), '---\nname: example-router\n---\n');

      const pkgLink = join(root, 'global-pkg');
      symlinkSync(join(root, 'store', 'pkg@1.0.0'), pkgLink);
      const logicalSkillPath = join(pkgLink, 'skills', 'example-router');
      const fake = createFakeSkillsCli({ recordRealpathOnAdd: true });

      const installed = await syncProviderCompanionSkill(
        {
          providerId,
          packageName: '@example/mearl-provider-device',
          nextSkill: { name: 'example-router', path: logicalSkillPath },
        },
        { captureSkills: async () => fake.cli },
      );
      expect(installed).toEqual({ status: 'installed', name: 'example-router' });
      expect(readProviderSkillReceipt(providerId)?.realPath).toBe(realpathSync(v1Dir));

      // Simulate pnpm replacing the global symlink and removing the old version directory.
      unlinkSync(pkgLink);
      symlinkSync(join(root, 'store', 'pkg@2.0.0'), pkgLink);
      rmSync(join(root, 'store', 'pkg@1.0.0'), { recursive: true, force: true });

      const updated = await syncProviderCompanionSkill(
        {
          providerId,
          packageName: '@example/mearl-provider-device',
          nextSkill: { name: 'example-router', path: logicalSkillPath },
          previousSkill: { name: 'example-router', path: logicalSkillPath },
        },
        { captureSkills: async () => fake.cli },
      );
      expect(updated).toEqual({ status: 'updated', name: 'example-router' });
      expect(readProviderSkillReceipt(providerId)?.realPath).toBe(realpathSync(v2Dir));

      // Simulate package removal before companion Skill cleanup runs on uninstall.
      unlinkSync(pkgLink);
      rmSync(join(root, 'store', 'pkg@2.0.0'), { recursive: true, force: true });
      const removed = await removeProviderCompanionSkill(
        { providerId, skill: { name: 'example-router', path: logicalSkillPath } },
        { captureSkills: async () => fake.cli },
      );
      expect(removed).toEqual({ status: 'removed', name: 'example-router' });
      expect(fake.installed).toEqual([]);
    },
  );

  it('refuses to overwrite or delete conflicting tracked, untracked, or Preset-managed global Skills', async () => {
    const trackedId = uniqueProviderId('tracked-conflict');
    const skillPath = '/global/node_modules/@example/mearl-provider-device/skills/example-router';
    const foreign = createFakeSkillsCli({
      installed: [
        { name: 'example-router', path: '/home/.agents/skills/example-router', scope: 'global' },
      ],
      tracked: [
        {
          name: 'example-router',
          source: 'https://github.com/other/repo',
          scope: 'global',
          sourceType: 'github',
          hashKind: 'git-tree',
        },
      ],
    });
    const trackedResult = await syncProviderCompanionSkill(
      {
        providerId: trackedId,
        packageName: '@example/mearl-provider-device',
        nextSkill: { name: 'example-router', path: skillPath },
      },
      { captureSkills: async () => foreign.cli },
    );
    expect(trackedResult).toMatchObject({ status: 'warning', name: 'example-router' });
    expect(trackedResult?.message).toContain('another source');
    expect(readProviderSkillReceipt(trackedId)).toBeUndefined();
    expect(foreign.calls.some(args => args[0] === 'add')).toBe(false);

    const untrackedId = uniqueProviderId('untracked-conflict');
    const untracked = createFakeSkillsCli({
      installed: [
        { name: 'example-router', path: '/home/.agents/skills/example-router', scope: 'global' },
      ],
    });
    const untrackedResult = await syncProviderCompanionSkill(
      {
        providerId: untrackedId,
        packageName: '@example/mearl-provider-device',
        nextSkill: { name: 'example-router', path: skillPath },
      },
      { captureSkills: async () => untracked.cli },
    );
    expect(untrackedResult).toMatchObject({ status: 'warning', name: 'example-router' });
    expect(untrackedResult?.message).toContain('not managed by Provider');
    expect(readProviderSkillReceipt(untrackedId)).toBeUndefined();

    const presetId = uniqueProviderId('preset-conflict');
    const presetManaged = createFakeSkillsCli({
      installed: [
        { name: 'example-router', path: '/home/.agents/skills/example-router', scope: 'global' },
      ],
      managedSkills: { 'example-router': { enabled: true } as never },
      recordTrackedOnAdd: false,
    });
    const presetResult = await syncProviderCompanionSkill(
      {
        providerId: presetId,
        packageName: '@example/mearl-provider-device',
        nextSkill: { name: 'example-router', path: skillPath },
      },
      { captureSkills: async () => presetManaged.cli },
    );
    expect(presetResult).toMatchObject({ status: 'warning', name: 'example-router' });
    expect(presetResult?.message).toContain('Preset');

    // Preset-managed Skill must also be protected on uninstall even if a receipt exists.
    const presetUninstallId = uniqueProviderId('preset-uninstall');
    const initialFake = createFakeSkillsCli({ recordTrackedOnAdd: false });
    await syncProviderCompanionSkill(
      {
        providerId: presetUninstallId,
        packageName: '@example/mearl-provider-device',
        nextSkill: { name: 'example-router', path: skillPath },
      },
      { captureSkills: async () => initialFake.cli },
    );
    const uninstallProtected = await removeProviderCompanionSkill(
      { providerId: presetUninstallId, skill: { name: 'example-router', path: skillPath } },
      { captureSkills: async () => presetManaged.cli },
    );
    expect(uninstallProtected).toMatchObject({ status: 'warning', name: 'example-router' });
    expect(uninstallProtected?.message).toContain('Preset');
    expect(presetManaged.calls.some(args => args[0] === 'remove')).toBe(false);
    expect(readProviderSkillReceipt(presetUninstallId)).toBeUndefined();
  });

  it('cleans up an obsolete Skill on rename, surfaces failed cleanup warnings, and preserves user replacements on uninstall', async () => {
    const providerId = uniqueProviderId('rename');
    const oldPath = '/global/node_modules/@example/mearl-provider-device/skills/old-router';
    const newPath = '/global/node_modules/@example/mearl-provider-device/skills/example-router';
    const fake = createFakeSkillsCli({});

    await syncProviderCompanionSkill(
      {
        providerId,
        packageName: '@example/mearl-provider-device',
        nextSkill: { name: 'old-router', path: oldPath },
      },
      { captureSkills: async () => fake.cli },
    );
    expect(fake.installed.map(s => s.name)).toEqual(['old-router']);

    const renamed = await syncProviderCompanionSkill(
      {
        providerId,
        packageName: '@example/mearl-provider-device',
        nextSkill: { name: 'example-router', path: newPath },
        previousSkill: { name: 'old-router', path: oldPath },
      },
      { captureSkills: async () => fake.cli },
    );
    expect(renamed).toEqual({ status: 'installed', name: 'example-router' });
    expect(fake.installed.map(s => s.name)).toEqual(['example-router']);

    // If obsolete removal fails during rename, surface the warning rather than discarding it.
    const failRemoveFake = createFakeSkillsCli({
      installed: [...fake.installed],
      tracked: [...fake.tracked],
      failRemove: 'permission denied',
    });
    const renameWithWarning = await syncProviderCompanionSkill(
      {
        providerId,
        packageName: '@example/mearl-provider-device',
        nextSkill: {
          name: 'next-router',
          path: '/global/node_modules/@example/mearl-provider-device/skills/next-router',
        },
        previousSkill: { name: 'example-router', path: newPath },
      },
      { captureSkills: async () => failRemoveFake.cli },
    );
    expect(renameWithWarning).toMatchObject({ status: 'warning', name: 'next-router' });
    expect(renameWithWarning?.message).toContain('permission denied');

    // Simulate user replacing the Skill with a different upstream repo before uninstalling the Provider.
    const replacedFake = createFakeSkillsCli({
      installed: [
        { name: 'next-router', path: '/home/.agents/skills/next-router', scope: 'global' },
      ],
      tracked: [
        {
          name: 'next-router',
          source: 'https://github.com/user/custom-router',
          scope: 'global',
          sourceType: 'github',
          hashKind: 'git-tree',
        },
      ],
    });
    const uninstallResult = await removeProviderCompanionSkill(
      {
        providerId,
        skill: {
          name: 'next-router',
          path: '/global/node_modules/@example/mearl-provider-device/skills/next-router',
        },
      },
      { captureSkills: async () => replacedFake.cli },
    );
    expect(uninstallResult).toMatchObject({ status: 'warning', name: 'next-router' });
    expect(replacedFake.installed.map(s => s.name)).toEqual(['next-router']);
    expect(readProviderSkillReceipt(providerId)).toBeUndefined();
  });

  it.each(['update', 'uninstall', 'replaced', 'missing current'])(
    'retries failed cleanup after a rename and checks ownership again on %s',
    async operation => {
      const providerId = uniqueProviderId('retry');
      const provider = { providerId, packageName: '@example/device' };
      const old = { name: 'old-router', path: '/global/skills/old-router' };
      const next = { name: 'new-router', path: '/global/skills/new-router' };
      const initial = { failRemove: 'temporarily unavailable' };
      const fake = createFakeSkillsCli(initial);
      const options = { captureSkills: async () => fake.cli };
      await syncProviderCompanionSkill({ ...provider, nextSkill: old }, options);
      const renamed = await syncProviderCompanionSkill(
        { ...provider, nextSkill: next, previousSkill: old },
        options,
      );
      expect(renamed).toMatchObject({ status: 'warning', name: next.name });
      expect(fake.installed.map(item => item.name)).toEqual([old.name, next.name]);
      initial.failRemove = '';
      if (operation === 'replaced') {
        fake.tracked.find(item => item.name === old.name)!.source = '/another/source';
      }
      if (operation === 'missing current') {
        fake.installed.splice(
          fake.installed.findIndex(item => item.name === next.name),
          1,
        );
      }
      if (operation === 'update') {
        await syncProviderCompanionSkill({ ...provider, nextSkill: next }, options);
        expect(fake.installed.map(item => item.name)).toEqual([next.name]);
        expect(readProviderSkillReceipt(providerId)?.name).toBe(next.name);
      }
      const result = await removeProviderCompanionSkill({ providerId, skill: next }, options);
      if (operation === 'missing current') {
        expect(result).toEqual({ status: 'removed', name: old.name });
      }
      if (operation === 'replaced') {
        expect(result?.message).toContain('another source');
        expect(fake.installed.map(item => item.name)).toEqual([old.name]);
      } else {
        expect(fake.installed).toEqual([]);
      }
      expect(readProviderSkillReceipt(providerId)).toBeUndefined();
    },
  );

  it('keeps a reactivated Skill when several obsolete removals were interrupted', async () => {
    const providerId = uniqueProviderId('reactivate');
    const initial = { failRemove: 'temporarily unavailable', recordTrackedOnAdd: false };
    const fake = createFakeSkillsCli(initial);
    const sync = (name: string) =>
      syncProviderCompanionSkill(
        {
          providerId,
          packageName: '@example/device',
          nextSkill: { name, path: `/global/skills/${name}` },
        },
        { captureSkills: async () => fake.cli },
      );
    await sync('first');
    await sync('second');
    await sync('third');
    initial.failRemove = '';
    fake.calls.length = 0;
    await expect(sync('first')).resolves.toMatchObject({ status: 'updated' });
    expect(fake.calls.some(args => args[0] === 'remove' && args[1] === 'first')).toBe(false);
    expect(fake.installed.map(item => item.name)).toEqual(['first']);
    expect(readProviderSkillReceipt(providerId)?.pendingCleanup).toBeUndefined();
  });

  it('fails closed on corrupt lockfiles, degrades on add rejections, and honors skipSkill including obsolete cleanup', async () => {
    const providerId = uniqueProviderId('safety');
    const skill = {
      name: 'example-router',
      path: '/global/node_modules/@example/mearl-provider-device/skills/example-router',
    };
    const fake = createFakeSkillsCli({ recordTrackedOnAdd: false });
    await syncProviderCompanionSkill(
      { providerId, packageName: '@example/mearl-provider-device', nextSkill: skill },
      { captureSkills: async () => fake.cli },
    );

    // Corrupt lockfile must fail closed (warning, no add/remove).
    const corrupt = createFakeSkillsCli({
      installed: [...fake.installed],
      readSourcesError: new Error('Invalid Skills source lock'),
    });
    const corruptUpdate = await syncProviderCompanionSkill(
      { providerId, packageName: '@example/mearl-provider-device', nextSkill: skill },
      { captureSkills: async () => corrupt.cli },
    );
    expect(corruptUpdate).toEqual({
      status: 'warning',
      name: 'example-router',
      message: 'Invalid Skills source lock',
    });
    expect(corrupt.calls.some(args => args[0] === 'add')).toBe(false);

    const corruptRemove = await removeProviderCompanionSkill(
      { providerId, skill },
      { captureSkills: async () => corrupt.cli },
    );
    expect(corruptRemove).toEqual({
      status: 'warning',
      name: 'example-router',
      message: 'Invalid Skills source lock',
    });
    expect(corrupt.calls.some(args => args[0] === 'remove')).toBe(false);

    // Unhandled rejection from cli.run(['add', ...]) must degrade to a warning.
    const throwingAdd = createFakeSkillsCli({ throwOnAdd: new Error('command timed out') });
    const addRejected = await syncProviderCompanionSkill(
      { providerId, packageName: '@example/mearl-provider-device', nextSkill: skill },
      { captureSkills: async () => throwingAdd.cli },
    );
    expect(addRejected).toEqual({
      status: 'warning',
      name: 'example-router',
      message: 'command timed out',
    });

    // skipSkill must skip both install and obsolete cleanup without capturing the Skills CLI.
    const captureSkills = vi.fn(async () => undefined);
    expect(
      await syncProviderCompanionSkill(
        { providerId, packageName: '@example/mearl-provider-device', nextSkill: undefined },
        { skipSkill: true, captureSkills },
      ),
    ).toBeUndefined();
    expect(captureSkills).not.toHaveBeenCalled();

    // Unavailable skills CLI degrades cleanly to warning.
    expect(
      await syncProviderCompanionSkill(
        { providerId, packageName: '@example/mearl-provider-device', nextSkill: skill },
        { captureSkills },
      ),
    ).toEqual({
      status: 'warning',
      name: 'example-router',
      message: 'skills and npx are both unavailable',
    });
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  claimLiveRecord,
  claimRecord,
  isDaemonRecordAlive,
  readLiveRecords,
  readRecord,
  removeInvalidRecord,
  removeRecordIfPid,
  writeRecord,
  writeRecordIfPid,
} from '../registry.js';

let tempDir: string | null = null;

afterEach(() => {
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  tempDir = null;
});

describe('daemon registry', () => {
  it('preserves a live record when a different pid tries to claim it', () => {
    tempDir = mkdtempSync(join(tmpdir(), 'mearl-registry-'));
    const file = join(tempDir, 'record.json');
    const record = { pid: process.pid };

    expect(claimLiveRecord(file, record)).toBeUndefined();
    expect(claimLiveRecord(file, { pid: 2_147_483_647 })).toBe(process.pid);
    expect(readRecord(file)).toEqual(record);
  });

  it.runIf(process.platform === 'linux')(
    'replaces a prior boot record and lock even if the pid is alive',
    () => {
      tempDir = mkdtempSync(join(tmpdir(), 'mearl-registry-'));
      const file = join(tempDir, 'record.json');
      const lockDir = `${file}.registry.lock`;
      const previousBoot = { pid: process.pid, startedAt: '2000-01-01T00:00:00.000Z' };
      writeRecord(file, previousBoot);
      mkdirSync(lockDir);
      writeFileSync(
        join(lockDir, 'owner.json'),
        JSON.stringify({ ...previousBoot, bootId: 'prior-boot' }),
      );

      const record = { pid: 2_147_483_647 };
      expect(claimLiveRecord(file, record)).toBeUndefined();
      expect(readRecord(file)).toEqual(record);
    },
  );

  it('acquires a record when a previous record is invalid', () => {
    tempDir = mkdtempSync(join(tmpdir(), 'mearl-registry-'));
    const file = join(tempDir, 'record.json');
    writeFileSync(file, '{}');

    expect(claimLiveRecord(file, { pid: process.pid })).toBeUndefined();
    expect(readRecord(file)).toEqual({ pid: process.pid });
  });

  it.runIf(process.platform === 'linux')(
    'only interprets start timestamps as process ownership when requested',
    () => {
      tempDir = mkdtempSync(join(tmpdir(), 'mearl-registry-'));
      const file = join(tempDir, 'record.json');
      const historical = { pid: process.pid, startedAt: '2000-01-01T00:00:00.000Z' };
      writeRecord(file, historical);

      expect(readLiveRecords(tempDir)).toEqual([historical]);
      expect(readLiveRecords(tempDir, isDaemonRecordAlive)).toEqual([]);
      expect(readRecord(file)).toBeNull();
    },
  );

  it('writes private records atomically', () => {
    tempDir = mkdtempSync(join(tmpdir(), 'mearl-registry-'));
    const file = join(tempDir, 'nested', 'record.json');
    const record = { pid: process.pid, token: 'sensitive' };

    writeRecord(file, record);

    expect(readRecord(file)).toEqual(record);
    if (process.platform !== 'win32') {
      expect(statSync(join(tempDir, 'nested')).mode & 0o777).toBe(0o700);
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
  });

  it('claims a record once and only lets its owner remove it', () => {
    tempDir = mkdtempSync(join(tmpdir(), 'mearl-registry-'));
    const file = join(tempDir, 'record.json');

    expect(claimRecord(file, { pid: 101 })).toBe(true);
    expect(claimRecord(file, { pid: 202 })).toBe(false);
    expect(writeRecordIfPid(file, 202, { pid: 202 })).toBe(false);
    expect(writeRecordIfPid(file, 101, { pid: 101, state: 'connected' })).toBe(true);
    expect(removeRecordIfPid(file, 202)).toBe(false);
    expect(readRecord(file)).toEqual({ pid: 101, state: 'connected' });
    expect(removeRecordIfPid(file, 101)).toBe(true);
    expect(readRecord(file)).toBeNull();
  });

  it('recovers stale mutation locks and invalid records', () => {
    tempDir = mkdtempSync(join(tmpdir(), 'mearl-registry-'));
    const file = join(tempDir, 'record.json');
    const lockDir = `${file}.registry.lock`;
    mkdirSync(lockDir);
    writeFileSync(
      join(lockDir, 'owner.json'),
      JSON.stringify({ pid: 2_147_483_647, token: 'stale' }),
    );

    expect(claimRecord(file, { pid: 101 })).toBe(true);
    expect(readRecord(file)).toEqual({ pid: 101 });
    expect(removeRecordIfPid(file, 101)).toBe(true);

    writeFileSync(file, '{invalid');
    expect(removeInvalidRecord(file)).toBe(true);
    expect(removeInvalidRecord(file)).toBe(false);
  });
});

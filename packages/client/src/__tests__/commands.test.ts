import { describe, expect, it } from 'vitest';
import { COMMAND_MAP } from '../commands.js';
import { TAB_ID_REQUIRED_ACTIONS } from '@mearl/browser-core';

describe('command parameter contracts', () => {
  it('does not expose retired internal business actions', () => {
    expect(COMMAND_MAP.has('get_api_schema')).toBe(false);
    expect(COMMAND_MAP.has('get_user_info')).toBe(false);
  });

  it.each(TAB_ID_REQUIRED_ACTIONS.filter(action => action !== 'capture_checkpoint'))(
    '%s exposes tabId as required',
    action => {
      expect(COMMAND_MAP.get(action)?.params?.find(param => param.name === 'tabId')).toMatchObject({
        required: true,
      });
    },
  );

  it('keeps required tabId command params aligned with the shared action contract', () => {
    const requiredByCommands = Array.from(COMMAND_MAP.values())
      .filter(command =>
        command.params?.some(param => param.name === 'tabId' && param.required === true),
      )
      .map(command => command.name)
      .sort();

    expect(requiredByCommands).toEqual(
      TAB_ID_REQUIRED_ACTIONS.filter(action => action !== 'capture_checkpoint').sort(),
    );
  });

  it('documents structured Provider options without changing built-in launch parameters', () => {
    const params = COMMAND_MAP.get('browser_manage')?.params ?? [];
    expect(params.find(param => param.name === 'providerOptions')?.description).toContain(
      'Structured',
    );
    expect(params.some(param => param.name === 'mode')).toBe(false);
    expect(params.some(param => param.name === 'sessionId')).toBe(false);
  });

  it('documents that device emulation depends on active debugger control', () => {
    const command = COMMAND_MAP.get('set_device_emulation');
    expect(command?.description).toContain('debugging control must be kept');
    expect(command?.params?.find(param => param.name === 'splitScreen')?.description).toContain(
      'landscape',
    );
  });

  it('exposes Protocol environment switching through App simulation', () => {
    const command = COMMAND_MAP.get('set_app_profile');

    expect(command?.params?.find(param => param.name === 'networkControl')).toMatchObject({
      type: 'object | null',
    });
  });
});

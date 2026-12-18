import { beforeEach, describe, expect, it } from 'vitest';
import {
  markToolboxToolRead,
  readToolboxUnreadState,
  syncToolboxUnreadTools,
} from '../toolboxUnreadBadge';

describe('toolboxUnreadBadge', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('establishes baseline on first sync without marking existing tools unread', () => {
    expect(readToolboxUnreadState()).toBeNull();
    expect(syncToolboxUnreadTools(['tool-a', 'tool-b'])).toEqual([]);
    expect(readToolboxUnreadState()).toEqual({
      knownIds: ['tool-a', 'tool-b'],
      unreadIds: [],
    });
  });

  it('marks newly registered tools unread and clears each when opened', () => {
    syncToolboxUnreadTools(['tool-a']);
    expect(syncToolboxUnreadTools(['tool-a', 'tool-b', 'tool-c'])).toEqual(['tool-b', 'tool-c']);

    expect(markToolboxToolRead('tool-b')).toEqual(['tool-c']);
    expect(syncToolboxUnreadTools(['tool-a', 'tool-b', 'tool-c'])).toEqual(['tool-c']);

    expect(markToolboxToolRead('tool-c')).toEqual([]);
    expect(readToolboxUnreadState()?.unreadIds).toEqual([]);
  });

  it('prunes uninstalled tools from unread list and re-marks if reinstalled later', () => {
    syncToolboxUnreadTools(['tool-a']);
    expect(syncToolboxUnreadTools(['tool-a', 'tool-b'])).toEqual(['tool-b']);
    expect(syncToolboxUnreadTools(['tool-a'])).toEqual([]);
    expect(syncToolboxUnreadTools(['tool-a', 'tool-b'])).toEqual(['tool-b']);
  });
});

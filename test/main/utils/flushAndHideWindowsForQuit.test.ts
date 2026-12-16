// @vitest-environment node
import { flushAndHideWindowsForQuit } from '@main/utils/flushAndHideWindowsForQuit';
import { describe, expect, it, vi } from 'vitest';

import type { BrowserWindow, Session } from 'electron';

function windowFor(session: Pick<Session, 'isPersistent' | 'flushStorageData'>, hide: () => void) {
  return {
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, session },
    hide,
  } as unknown as BrowserWindow;
}

describe('approved native quit storage boundary', () => {
  it('flushes each original persistent session before any window is hidden', () => {
    const order: string[] = [];
    const first = { isPersistent: () => true, flushStorageData: () => order.push('first saved') };
    const second = { isPersistent: () => true, flushStorageData: () => order.push('second saved') };
    flushAndHideWindowsForQuit([
      windowFor(first, () => order.push('first hidden')),
      windowFor(first, () => order.push('shared session hidden')),
      windowFor(second, () => order.push('second hidden')),
    ]);
    expect(order).toEqual([
      'first saved',
      'second saved',
      'first hidden',
      'shared session hidden',
      'second hidden',
    ]);
  });

  it('does not turn temporary or destroyed renderer sessions into persistent storage', () => {
    const flush = vi.fn();
    const hide = vi.fn();
    const temporary = windowFor({ isPersistent: () => false, flushStorageData: flush }, hide);
    const destroyed = {
      isDestroyed: () => true,
      get webContents() {
        throw new Error('Destroyed window accessed');
      },
      hide: () => {
        throw new Error('Destroyed window hidden');
      },
    } as unknown as BrowserWindow;
    const empty = {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => true,
        get session() {
          throw new Error('Destroyed renderer accessed');
        },
      },
      hide,
    } as unknown as BrowserWindow;
    flushAndHideWindowsForQuit([temporary, destroyed, empty]);
    expect(flush).not.toHaveBeenCalled();
    expect(hide).toHaveBeenCalledTimes(2);
  });

  it('preserves the visible windows when the existing quit flow catches a storage failure', () => {
    const hide = vi.fn();
    const failure = new Error('TEST storage unavailable');
    const session = {
      isPersistent: () => true,
      flushStorageData: () => {
        throw failure;
      },
    };
    expect(() => flushAndHideWindowsForQuit([windowFor(session, hide)])).toThrow(failure);
    expect(hide).not.toHaveBeenCalled();
  });
});

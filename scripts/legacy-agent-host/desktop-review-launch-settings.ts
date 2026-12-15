import assert from 'node:assert/strict';
import type { UiCdpPort } from './desktop-ui-controls.ts';

/** Use the original disclosure's keyboard action, not a coordinate that can move during Host hydration. */
export async function expandOriginalReviewLaunchSettings(
  cdp: UiCdpPort,
  options: {
    controlId: string;
    assertOwnedRenderer(): void;
    step(value: Record<string, unknown>): void;
  }
): Promise<void> {
  assert.match(options.controlId, /^[A-Za-z0-9_:-]{1,128}$/);
  const deadline = Date.now() + 30_000;
  const current = () => {
    options.assertOwnedRenderer();
    assert.ok(Date.now() < deadline, 'Original optional settings input deadline expired');
  };
  current();
  await cdp.send('Page.bringToFront');
  current();
  const expression = `(() => {
    const buttons=[...document.querySelectorAll('[role="dialog"] button[aria-controls]')]
      .filter(button=>button.getAttribute('aria-controls')===${JSON.stringify(options.controlId)});
    if(buttons.length!==1)return 'invalid';
    const button=buttons[0],dialog=button.closest('[role="dialog"]'),active=document.activeElement;
    if(!dialog||!dialog.contains(active)||document.visibilityState!=='visible'||!document.hasFocus()||
      !button.textContent.includes('Optional launch settings')||button.disabled||
      button.getAttribute('aria-disabled')==='true'||!button.getClientRects().length||
      getComputedStyle(button).visibility!=='visible')return 'invalid';
    const expanded=button.getAttribute('aria-expanded');
    return expanded==='true'?'open':expanded!=='false'?'invalid':active===button?'focused':'closed';
  })()`;
  const read = async () => {
    current();
    const value = await cdp.evaluate(expression);
    current();
    assert.ok(
      value === 'open' || value === 'closed' || value === 'focused',
      'Original optional settings control unavailable'
    );
    return value;
  };
  const key = async (name: 'Tab' | ' ', code: 'Tab' | 'Space', keyCode: number) => {
    current();
    if (code === 'Space') {
      assert.equal(
        await cdp.evaluate(expression),
        'focused',
        'Original optional settings focus changed before input'
      );
      current();
    }
    if (code === 'Space')
      options.step({
        action: 'keyboardActivate',
        label: 'expand original optional launch settings',
        state: 'attempted',
      });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: name,
      code,
      windowsVirtualKeyCode: keyCode,
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: name,
      code,
      windowsVirtualKeyCode: keyCode,
    });
    current();
  };
  for (let i = 0; i <= 16; i++) {
    const state = await read();
    if (state === 'open') return;
    if (state === 'focused') {
      // Recheck focus after the potentially expensive ownership observation. No
      // business mutation, pointer replay or DOM-dispatched event is used.
      await key(' ', 'Space', 32);
      assert.equal(await read(), 'open', 'Original optional launch settings did not open');
      return;
    }
    assert.ok(i < 16, 'Original optional settings keyboard focus unavailable');
    await key('Tab', 'Tab', 9);
  }
}

import { act, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { useMentionDetection } from '@renderer/hooks/useMentionDetection';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('mention selection updates', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('settles repeated selection notifications but still repositions after scrolling', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    let renders = 0;
    let repeatedNotifications = 0;
    let selection: (() => void) | undefined;
    let current: ReturnType<typeof useMentionDetection>;

    function Editor(): React.JSX.Element {
      const textareaRef = useRef<HTMLTextAreaElement>(null);
      const [value, setValue] = useState('@alice');
      const mention = useMentionDetection({ value, onValueChange: setValue, textareaRef });
      current = mention;
      renders += 1;
      selection = () =>
        mention.handleSelect({
          target: textareaRef.current,
        } as unknown as React.SyntheticEvent<HTMLTextAreaElement>);
      useLayoutEffect(() => {
        if (mention.isOpen && repeatedNotifications < 5) {
          repeatedNotifications += 1;
          selection?.();
        }
      });
      return <textarea ref={textareaRef} value={value} readOnly style={{ lineHeight: '20px' }} />;
    }

    try {
      await act(async () => root.render(<Editor />));
      const textarea = container.querySelector('textarea')!;
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      await act(async () => selection?.());
      expect(renders).toBe(2);
      expect(repeatedNotifications).toBe(1);
      textarea.scrollTop = 10;
      await act(async () => selection?.());
      expect(renders).toBe(3);
      expect(repeatedNotifications).toBe(2);
      expect(current!.dropdownPosition?.top).toBe(20);
      await act(async () => current!.setSelectedIndex(1));
      await act(async () => selection?.());
      expect(current!.selectedIndex).toBe(1);
      await act(async () => current!.dismiss());
      expect(current!.isOpen).toBe(false);
      await act(async () => selection?.());
      expect(current!.isOpen).toBe(true);
      expect(current!.selectedIndex).toBe(0);
      expect(current!.dropdownPosition?.top).toBe(20);
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});

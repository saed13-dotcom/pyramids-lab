import { useState, useCallback, useRef, useEffect } from 'react';
import toast from 'react-hot-toast';

export interface UseCopyToClipboardOptions {
  resetDelayMs?: number;
  toastMessage?: string | false;
}

export function useCopyToClipboard(options: UseCopyToClipboardOptions = {}) {
  const { resetDelayMs = 2000, toastMessage = false } = options;
  const [copied, setCopied] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const copy = useCallback(
    async (text: string, key?: string, customToast?: string | false) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        if (key !== undefined) setCopiedKey(key);

        const msg = customToast !== undefined ? customToast : toastMessage;
        if (msg) toast.success(msg);

        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
          setCopied(false);
          setCopiedKey(null);
        }, resetDelayMs);
        return true;
      } catch (err) {
        console.error('Failed to copy to clipboard:', err);
        toast.error('Failed to copy to clipboard');
        return false;
      }
    },
    [resetDelayMs, toastMessage]
  );

  return { copied, copiedKey, copy };
}

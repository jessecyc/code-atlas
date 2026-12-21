import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button, type ButtonProps } from '../../components/Button';
import { toast } from '../project/toast';

const COPIED_MS = 2500;

/** Puts text on the clipboard. `copied` is true for a moment afterwards. */
export function useCopy(): { copied: boolean; copy: (text: string) => Promise<boolean> } {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      return true;
    } catch {
      toast('Your browser did not allow copying. Select the text and copy it yourself, or save it as a file.', { tone: 'info' });
      return false;
    }
  };
  return { copied, copy };
}

/** `text` is made when the button is pressed */
export function CopyButton({ text, children, onCopied, ...rest }: Omit<ButtonProps, 'onClick' | 'onCopy'> & { text: () => string; onCopied?: () => void }) {
  const { copied, copy } = useCopy();
  return (
    <Button
      {...rest}
      onClick={() => {
        void copy(text()).then((ok) => {
          if (ok) onCopied?.();
        });
      }}
    >
      {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      <span role="status">{copied ? 'Copied' : children}</span>
    </Button>
  );
}

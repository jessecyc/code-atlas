/**
 * Reduced motion = the user's in-app setting OR the OS-level prefers-reduced-motion.
 * Used to disable animated panning, edge animation and smooth scrolling.
 */
import { useEffect, useState } from 'react';
import { useUi } from '../../state/ui';

const QUERY = '(prefers-reduced-motion: reduce)';

export function useReducedMotion(): boolean {
  const pref = useUi((s) => s.reducedMotion);
  const [media, setMedia] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(QUERY).matches : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(QUERY);
    const onChange = () => setMedia(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return pref || media;
}

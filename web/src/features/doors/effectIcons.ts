/** One icon per effect. It always stands beside its word. */
import { AppWindow, Bot, BookOpen, Globe, Play, Save, Send, StickyNote, Trash2, type LucideIcon } from 'lucide-react';
import type { EffectKind } from '@codeatlas/shared';

export const EFFECT_ICONS: Record<EffectKind, LucideIcon> = {
  reads: BookOpen,
  saves: Save,
  deletes: Trash2,
  'asks-ai': Bot,
  'calls-service': Globe,
  'sends-message': Send,
  'starts-program': Play,
  'browser-storage': StickyNote,
  'opens-page': AppWindow,
};

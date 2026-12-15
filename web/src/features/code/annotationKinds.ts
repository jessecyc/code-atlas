/** Label, gutter letter and icon for each code annotation kind (letters keep meaning off color). */
import { Database, Globe, GraduationCap, Network, Route, Signpost, Sparkles, Workflow } from 'lucide-react';
import type { CodeAnnotation } from '@codeatlas/shared';

export const ANNOTATION_KIND: Record<CodeAnnotation['kind'], { label: string; letter: string; Icon: typeof Globe }> = {
  node: { label: 'Component', letter: 'N', Icon: Network },
  'flow-step': { label: 'Flow step', letter: 'F', Icon: Workflow },
  'entry-point': { label: 'Entry point', letter: 'E', Icon: Signpost },
  concept: { label: 'Concept', letter: 'C', Icon: GraduationCap },
  route: { label: 'Route', letter: 'R', Icon: Route },
  'data-access': { label: 'Data access', letter: 'D', Icon: Database },
  'http-call': { label: 'HTTP call', letter: 'H', Icon: Globe },
  'ai-call': { label: 'AI call', letter: 'A', Icon: Sparkles },
};

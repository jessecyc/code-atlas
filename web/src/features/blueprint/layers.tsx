/** The look of the layers: one colour and one sign each, always together with the name. */
import { AppWindow, Boxes, Braces, Cloud, Database, DoorOpen, Play, Puzzle, type LucideIcon } from 'lucide-react';
import { BLUEPRINT_LAYERS, type BlueprintLayer } from '@codeatlas/shared';

export const LAYER_LOOK: Record<BlueprintLayer, { color: string; Icon: LucideIcon }> = {
  screens: { color: 'var(--layer-interface)', Icon: AppWindow },
  browser: { color: 'var(--layer-actor)', Icon: Puzzle },
  entrance: { color: 'var(--layer-application)', Icon: DoorOpen },
  logic: { color: 'var(--layer-domain)', Icon: Braces },
  services: { color: 'var(--layer-ai)', Icon: Cloud },
  data: { color: 'var(--layer-data)', Icon: Database },
  helpers: { color: 'var(--layer-crosscutting)', Icon: Boxes },
  start: { color: 'var(--layer-tooling)', Icon: Play },
};
export const layerOf = (id: BlueprintLayer) => BLUEPRINT_LAYERS.find((l) => l.id === id)!;

export function LayerTag({ layer }: { layer: BlueprintLayer }) {
  const { color, Icon } = LAYER_LOOK[layer];
  return (
    <span className="bp-tag" style={{ color }}>
      <Icon size={14} aria-hidden /> {layerOf(layer).label}
    </span>
  );
}

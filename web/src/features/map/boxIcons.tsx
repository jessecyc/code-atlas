/** One sign per kind of box. The words say the same; the sign only helps to find it again. */
import { Cloud, Database, Globe, HardDrive, Monitor, NotebookText, Server, SquareTerminal, User, type LucideIcon } from 'lucide-react';
import type { MapBox, MapColumn } from '@codeatlas/shared';

const BY_COLUMN: Record<MapColumn, LucideIcon> = { people: User, see: Monitor, work: Server, store: Database, outside: Cloud };
/** by what the part is, as the server names its kinds */
const BY_TITLE: [RegExp, LucideIcon][] = [
  [/^Notebook/, NotebookText],
  [/^(Start program|Command-line|Scripts)/, SquareTerminal],
  [/^Online service/, Globe],
  [/^(Files on this computer|Browser storage)/, HardDrive],
];

export function BoxIcon({ box, size = 18 }: { box: Pick<MapBox, 'column' | 'title'>; size?: number }) {
  const Icon = BY_TITLE.find(([re]) => re.test(box.title))?.[1] ?? BY_COLUMN[box.column];
  return <Icon size={size} className={`box-icon ${box.column}`} aria-hidden />;
}

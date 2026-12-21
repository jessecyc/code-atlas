/** The place to drop a folder or a ZIP file. It shows that it is ready while something is held over it. */
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { readDrop, type Dropped } from './droppedItem';
import './import.css';

const hasFiles = (e: DragEvent): boolean => e.dataTransfer.types.includes('Files');

/** A file dropped beside the area would make the browser leave the page and open the file. */
function useNoAccidentalOpening() {
  useEffect(() => {
    const stay = (e: globalThis.DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', stay);
    window.addEventListener('drop', stay);
    return () => {
      window.removeEventListener('dragover', stay);
      window.removeEventListener('drop', stay);
    };
  }, []);
}

interface DropAreaProps {
  onDrop: (dropped: Dropped) => void;
  disabled?: boolean;
  /** something was chosen already */
  filled?: boolean;
  children: ReactNode;
}

export function DropArea({ onDrop, disabled = false, filled = false, children }: DropAreaProps) {
  useNoAccidentalOpening();
  const [over, setOver] = useState(false);
  // moving over a child fires "leave" for the parent: count instead of believing it
  const depth = useRef(0);
  const enter = (by: 1 | -1) => (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth.current = Math.max(0, depth.current + by);
    setOver(depth.current > 0);
  };
  const drop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth.current = 0;
    setOver(false);
    if (disabled) return;
    void readDrop(e.dataTransfer.items).then((dropped) => dropped && onDrop(dropped));
  };
  return (
    <div
      className={['drop-area', over && !disabled ? 'over' : '', filled ? 'filled' : ''].filter(Boolean).join(' ')}
      onDragEnter={enter(1)}
      onDragLeave={enter(-1)}
      onDragOver={(e) => hasFiles(e) && e.preventDefault()}
      onDrop={drop}
    >
      {children}
    </div>
  );
}

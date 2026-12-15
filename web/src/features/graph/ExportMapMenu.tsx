/**
 * "Export map" toolbar menu (BRD FR-18 P1): SVG (vector, self-contained) or PNG (the same SVG rasterised
 * in the browser at 2x through an <img> + <canvas>). Exports exactly what is drawn - current lens, level,
 * open groups, filters and isolation - from the current layout positions; nothing is sent to the server.
 * Colors are resolved from the active theme at export time.
 */
import { useState } from 'react';
import { Download, FileCode2, Image as ImageIcon } from 'lucide-react';
import { errorMessage } from '../../lib/api';
import { Popover } from './Popover';
import { buildMapSvg, exportFileName, pngScale, resolvePalette, type MapSvgInput } from './mapSvg';

export interface MapExportSource {
  /** layout + labels of what is drawn now; null when the map is not ready */
  input: Omit<MapSvgInput, 'palette'>;
  fileParts: { project: string; revision: string; lens: string };
}

/** concrete theme colors for the export, read from the explorer element (falls back to the light tokens) */
export function themePalette(root?: Element | null) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return resolvePalette(() => null);
  const el = root ?? document.querySelector('.ax-explorer') ?? document.documentElement;
  const cs = window.getComputedStyle(el);
  return resolvePalette((name) => cs.getPropertyValue(name));
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.replace(/[\\/:*?"<>|]+/g, '-');
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4_000);
}

/**
 * Rasterise an SVG document: data: URL (allowed by the app's img-src CSP; blob: is not) into an <img>,
 * drawn onto a canvas at `scale`, encoded with canvas.toBlob. The SVG has no external references, so the
 * canvas is never tainted.
 */
export function rasterizeSvg(svg: string, width: number, height: number, scale: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const g = canvas.getContext('2d');
        if (!g) throw new Error('This browser cannot draw on a canvas.');
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The browser could not encode the PNG (the map may be too large).'))), 'image/png');
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    };
    img.onerror = () => reject(new Error('The browser could not render the exported SVG.'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

export function ExportMapMenu({ getSource, disabledReason }: { getSource: () => MapExportSource | null; disabledReason?: string | null }) {
  const [busy, setBusy] = useState<'svg' | 'png' | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const run = async (format: 'svg' | 'png', close: () => void) => {
    setError('');
    setStatus('');
    const src = getSource();
    if (!src) {
      setError('The map is still being arranged. Try again in a moment.');
      return;
    }
    setBusy(format);
    try {
      const now = new Date();
      const result = buildMapSvg({ ...src.input, palette: themePalette(), meta: { ...src.input.meta, generatedAt: now } });
      const { project, revision, lens } = src.fileParts;
      if (format === 'svg') {
        downloadBlob(new Blob([result.svg], { type: 'image/svg+xml;charset=utf-8' }), exportFileName(project, revision, lens, 'svg', now));
        setStatus(`SVG downloaded (${result.nodes} parts, ${result.edges} relationships).`);
        close();
      } else {
        const scale = pngScale(result.width, result.height);
        if (!scale) throw new Error('This map is too large for a PNG. Export it as SVG, or collapse some groups first.');
        setStatus('Preparing the PNG…');
        const blob = await rasterizeSvg(result.svg, result.width, result.height, scale);
        downloadBlob(blob, exportFileName(project, revision, lens, 'png', now));
        setStatus(`PNG downloaded (${Math.round(result.width * scale)} × ${Math.round(result.height * scale)} px).`);
        close();
      }
    } catch (e) {
      setError(errorMessage(e).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Popover
        title="Export map"
        align="end"
        width={320}
        triggerLabel={disabledReason ? `Export map (${disabledReason})` : 'Export map as SVG or PNG'}
        disabled={Boolean(disabledReason)}
        trigger={
          <>
            <Download size={14} aria-hidden /> <span className="ax-hide-sm">Export</span>
          </>
        }
      >
        {(close) => (
          <div className="col" style={{ gap: 4 }}>
            <p className="xs subtle" style={{ margin: '0 0 4px' }}>
              Exports what is drawn now: lens, architecture level, open groups and filters, with a title, legend and your aliases. Selection and highlights are not included.
            </p>
            <button type="button" className="ax-menu-item" disabled={busy !== null} onClick={() => void run('svg', close)}>
              <FileCode2 size={15} aria-hidden />
              <span className="col grow" style={{ gap: 0, alignItems: 'flex-start' }}>
                <span className="small" style={{ fontWeight: 600 }}>
                  SVG (vector){busy === 'svg' ? ' — preparing…' : ''}
                </span>
                <span className="xs subtle">Sharp at any size; opens in browsers, slides and diagram tools.</span>
              </span>
            </button>
            <button type="button" className="ax-menu-item" disabled={busy !== null} onClick={() => void run('png', close)}>
              <ImageIcon size={15} aria-hidden />
              <span className="col grow" style={{ gap: 0, alignItems: 'flex-start' }}>
                <span className="small" style={{ fontWeight: 600 }}>
                  PNG (image, 2×){busy === 'png' ? ' — preparing…' : ''}
                </span>
                <span className="xs subtle">For chats and documents that do not accept SVG.</span>
              </span>
            </button>
            {error ? (
              <p className="xs" role="alert" style={{ margin: '4px 0 0', color: 'var(--danger)' }}>
                {error}
              </p>
            ) : null}
            <p className="xs subtle" style={{ margin: '4px 0 0' }}>
              Created in your browser; nothing is uploaded. Static analysis, not runtime-observed.
            </p>
          </div>
        )}
      </Popover>
      <span className="sr-only" role="status" aria-live="polite">
        {status}
      </span>
    </>
  );
}

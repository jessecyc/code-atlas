/**
 * BuildContext: the shared, mutable state of one architecture build.
 *
 * Holds indexes over the inputs (files, parsed facts, symbols), the node and edge
 * registries (edges are merged by id so aggregation is natural), and the issue /
 * uncertainty collectors. Every builder step receives the context.
 */
import type {
  AnalysisIssue,
  ArchEdge,
  ArchLevel,
  ArchNode,
  EdgeKind,
  Evidence,
  EvidenceStatus,
  InventoryFile,
  Layer,
  ManifestInfo,
  NodeKind,
  ParsedFile,
  ProvenanceMethod,
  SourceRef,
  SymbolInfo,
} from '@codeatlas/shared';
import { dedupeRefs, refKindForClass, strongerStatus } from './util.js';

/** Inputs of one build (mirrors BuildInput in ../build.ts; kept here to avoid an import cycle). */
export interface BuildSources {
  revisionId: string;
  projectName: string;
  inventory: InventoryFile[];
  contents: Map<string, string>;
  parsed: ParsedFile[];
  manifests: ManifestInfo[];
  parsers: Record<string, string>;
  issues: AnalysisIssue[];
  redactedValues: number;
  truncated: boolean;
  signal?: AbortSignal;
}

export interface FileEntry {
  /** mutable copy of the inventory record that ends up in the bundle */
  inv: InventoryFile;
  parsed: ParsedFile | null;
  content: string | null;
}

/** A place in a file that shows something. */
export interface Proof {
  path: string;
  line: number;
}

/** A command that starts the program: an npm script, a file to double-click, a container command. */
export interface StartCommand extends Proof {
  /** "npm start", "start.bat", "Dockerfile" */
  label: string;
  text: string;
}

/** A part of the project (A1): something that runs, opens or is shared on its own. See units.ts. */
export interface UnitInfo {
  id: string;
  /** its folder; '' for files that lie directly in the top folder */
  root: string;
  /** every folder that belongs to it, `root` included */
  folders: string[];
  kind: NodeKind;
  name: string;
  manifest: ManifestInfo | null;
  /** lines that show it is a part of its own */
  proof: Proof[];
  /** why it has this kind, as the end of the sentence "it ..." */
  kindRationale: string;
  tags: string[];
  /** frameworks that draw its pages or answer its requests ("Streamlit", "Express") */
  frameworks: string[];
  /** start commands that name it */
  startedBy: StartCommand[];
  /** product: part of the running app; development: helper code the app neither starts nor uses */
  scope: 'product' | 'development';
}

export interface NodeInit {
  id: string;
  kind: NodeKind;
  level: ArchLevel;
  name: string;
  parentId?: string | null;
  layer: Layer;
  summary: string;
  documented?: ArchNode['documented'];
  tags?: string[];
  files?: string[];
  symbols?: string[];
  evidence: Evidence;
  confidence?: number;
  external?: boolean;
}

export interface EdgeInit {
  kind: EdgeKind;
  source: string;
  target: string;
  /** label fragment; fragments accumulate and are composed when edges are finalized */
  label?: string;
  /** data fragment (table, channel, payload); accumulates */
  data?: string;
  protocol?: string;
  async?: boolean;
  crossCutting?: boolean;
  /** underlying references represented (default 1) */
  weight?: number;
  refs?: SourceRef[];
  status?: EvidenceStatus;
  method?: ProvenanceMethod;
  rationale?: string;
  confidence?: number;
  /** explicit description (otherwise composed at finalization) */
  description?: string;
}

/** Book-keeping kept beside each edge while it is being aggregated. */
export interface EdgeAux {
  labels: Set<string>;
  data: Set<string>;
  rationales: Set<string>;
  /** number of distinct contributions merged into this edge */
  contributions: number;
  explicitDescription: string | null;
}

export class BuildContext {
  readonly revisionId: string;
  readonly projectName: string;
  readonly src: BuildSources;

  readonly files = new Map<string, FileEntry>();
  readonly parsedByPath = new Map<string, ParsedFile>();
  readonly symbolById = new Map<string, SymbolInfo>();
  readonly symbolsByFile = new Map<string, SymbolInfo[]>();

  readonly nodes = new Map<string, ArchNode>();
  readonly edges = new Map<string, ArchEdge>();
  readonly edgeAux = new Map<string, EdgeAux>();

  readonly issues: AnalysisIssue[] = [];
  readonly uncertainties: string[] = [];

  /** set when units are detected */
  units: UnitInfo[] = [];
  readonly unitOfFile = new Map<string, string>();
  /** file path -> deepest A2 component id */
  readonly componentOfFile = new Map<string, string>();
  sysId = '';

  /** call relations resolved by the builder's name matching (heuristic), keyed "from->to" */
  readonly heuristicCalls = new Set<string>();
  /** route objects whose path was completed with a detected mount prefix: route -> mount ref */
  readonly mountedRoutes = new Map<object, { prefix: string; ref: SourceRef }>();

  private issueSeq = 0;
  private onceKeys = new Set<string>();

  /** true the first time a key is seen (for one-time issues/notes) */
  once(key: string): boolean {
    if (this.onceKeys.has(key)) return false;
    this.onceKeys.add(key);
    return true;
  }

  constructor(src: BuildSources) {
    this.src = src;
    this.revisionId = src.revisionId;
    this.projectName = src.projectName;

    for (const f of src.inventory) {
      this.files.set(f.path, { inv: { ...f }, parsed: null, content: src.contents.get(f.path) ?? null });
    }
    for (const p of src.parsed) {
      const entry = this.files.get(p.path);
      if (!entry) continue; // parsed facts for a path we do not know are ignored
      entry.parsed = p;
      this.parsedByPath.set(p.path, p);
      const list: SymbolInfo[] = [];
      for (const s of p.symbols) {
        if (this.symbolById.has(s.id)) continue;
        this.symbolById.set(s.id, s);
        list.push(s);
      }
      this.symbolsByFile.set(p.path, list);
    }
  }

  /** eligible = not excluded */
  eligibleFiles(): FileEntry[] {
    return [...this.files.values()].filter((f) => f.inv.status !== 'excluded');
  }

  /**
   * Parsed facts of the files that take part in the architecture. Files classified as auxiliary
   * (e.g. code in example/fixture/docs directories that no unit owns) are left out, so they never
   * contribute stores, technologies, entry points, flows or archetypes.
   */
  parsedFiles(): ParsedFile[] {
    return [...this.parsedByPath.values()].filter((p) => !this.files.get(p.path)?.inv.auxiliary);
  }

  checkAbort(): void {
    if (this.src.signal?.aborted) {
      const e = new Error('Analysis canceled');
      e.name = 'AbortError';
      throw e;
    }
  }

  // -------------------------------------------------------------------------
  // References and issues
  // -------------------------------------------------------------------------

  ref(path: string, startLine?: number, endLine?: number, extra?: Partial<SourceRef>): SourceRef {
    const entry = this.files.get(path);
    const r: SourceRef = { revisionId: this.revisionId, path, kind: refKindForClass(entry?.inv.fileClass) };
    if (startLine !== undefined && startLine > 0) {
      r.startLine = startLine;
      r.endLine = endLine !== undefined && endLine >= startLine ? endLine : startLine;
    }
    return extra ? { ...r, ...extra } : r;
  }

  /** whole-file reference (line range when the line count is known) */
  fileRef(path: string): SourceRef {
    const entry = this.files.get(path);
    const lines = entry?.inv.lines ?? 0;
    return lines > 0 ? this.ref(path, 1, lines) : this.ref(path);
  }

  symbolRef(sym: SymbolInfo): SourceRef {
    return this.ref(sym.path, sym.startLine, sym.endLine, { symbol: sym.qualifiedName });
  }

  issue(severity: AnalysisIssue['severity'], code: string, message: string, opts: { recovery?: string; path?: string } = {}): void {
    this.issueSeq++;
    const issue: AnalysisIssue = { id: `build:${code}:${this.issueSeq}`, severity, stage: 'analysis', code, message };
    if (opts.recovery) issue.recovery = opts.recovery;
    if (opts.path) issue.path = opts.path;
    this.issues.push(issue);
  }

  uncertain(text: string): void {
    if (!this.uncertainties.includes(text)) this.uncertainties.push(text);
  }

  // -------------------------------------------------------------------------
  // Nodes
  // -------------------------------------------------------------------------

  addNode(init: NodeInit): ArchNode {
    const existing = this.nodes.get(init.id);
    if (existing) return existing;
    const node: ArchNode = {
      id: init.id,
      kind: init.kind,
      level: init.level,
      name: init.name,
      parentId: init.parentId ?? null,
      alsoIn: [],
      layer: init.layer,
      summary: init.summary,
      tags: init.tags ?? [],
      technologies: [],
      concepts: [],
      files: init.files ?? [],
      symbols: init.symbols ?? [],
      evidence: { ...init.evidence, refs: dedupeRefs(init.evidence.refs) },
      confidence: init.confidence ?? 0.9,
      childCount: 0,
      fileCount: 0,
      external: init.external ?? false,
      flows: [],
      entryPoints: [],
      tests: [],
    };
    if (init.documented) node.documented = init.documented;
    this.nodes.set(node.id, node);
    return node;
  }

  node(id: string): ArchNode | undefined {
    return this.nodes.get(id);
  }

  /** append evidence refs to a node (deduped, capped) */
  addNodeRefs(id: string, refs: SourceRef[], cap = 20): void {
    const n = this.nodes.get(id);
    if (!n) return;
    n.evidence.refs = dedupeRefs([...n.evidence.refs, ...refs], cap);
  }

  /** ancestors of a node following parentId (nearest first) */
  ancestors(id: string): ArchNode[] {
    const out: ArchNode[] = [];
    const seen = new Set<string>();
    let cur = this.nodes.get(id);
    while (cur && cur.parentId && !seen.has(cur.parentId)) {
      seen.add(cur.parentId);
      const p = this.nodes.get(cur.parentId);
      if (!p) break;
      out.push(p);
      cur = p;
    }
    return out;
  }

  /** nearest ancestor-or-self at the given level */
  liftTo(id: string, level: ArchLevel): string | null {
    const n = this.nodes.get(id);
    if (!n) return null;
    if (n.level === level) return n.id;
    for (const a of this.ancestors(id)) if (a.level === level) return a.id;
    return null;
  }

  /** unit (A1) that contains a node, if any */
  unitOf(id: string): string | null {
    const n = this.nodes.get(id);
    if (!n) return null;
    if (n.level === 'A1') return n.id;
    for (const a of this.ancestors(id)) if (a.level === 'A1') return a.id;
    return null;
  }

  /** first A2 ancestor-or-self that is a top-level component (parent is not a component) */
  topComponentOf(id: string): string | null {
    let comp: string | null = null;
    const n = this.nodes.get(id);
    if (n?.level === 'A2') comp = n.id;
    for (const a of this.ancestors(id)) if (a.level === 'A2') comp = a.id;
    return comp;
  }

  // -------------------------------------------------------------------------
  // Edges (merged by id: "<kind>|<source>|<target>")
  // -------------------------------------------------------------------------

  addEdge(init: EdgeInit): ArchEdge | null {
    if (init.source === init.target) return null;
    const id = `${init.kind}|${init.source}|${init.target}`;
    const weight = init.weight ?? 1;
    const status = init.status ?? 'source-confirmed';
    const method = init.method ?? 'deterministic';
    let edge = this.edges.get(id);
    let aux = this.edgeAux.get(id);
    if (!edge || !aux) {
      edge = {
        id,
        source: init.source,
        target: init.target,
        kind: init.kind,
        label: '',
        description: '',
        async: init.async ?? false,
        crossCutting: init.crossCutting ?? false,
        weight: 0,
        evidence: { status, method, refs: [] },
        confidence: init.confidence ?? (status === 'source-confirmed' ? 0.9 : 0.6),
        flows: [],
      };
      if (init.protocol) edge.protocol = init.protocol;
      aux = { labels: new Set(), data: new Set(), rationales: new Set(), contributions: 0, explicitDescription: null };
      this.edges.set(id, edge);
      this.edgeAux.set(id, aux);
    } else {
      // merge: strongest status wins; deterministic beats heuristic when any part is deterministic
      const merged = strongerStatus(edge.evidence.status, status);
      if (merged !== edge.evidence.status) {
        edge.evidence.status = merged;
        edge.evidence.method = method;
      } else if (merged === status && method === 'deterministic') {
        edge.evidence.method = 'deterministic';
      }
      edge.confidence = Math.max(edge.confidence, init.confidence ?? (status === 'source-confirmed' ? 0.9 : 0.6));
      if (init.async) edge.async = true;
      if (init.crossCutting) edge.crossCutting = true;
      if (init.protocol && !edge.protocol) edge.protocol = init.protocol;
    }
    edge.weight += weight;
    aux.contributions++;
    if (init.label) aux.labels.add(init.label);
    if (init.data) aux.data.add(init.data);
    if (init.rationale) aux.rationales.add(init.rationale);
    if (init.description) aux.explicitDescription = init.description;
    if (init.refs?.length) edge.evidence.refs = dedupeRefs([...edge.evidence.refs, ...init.refs]);
    return edge;
  }
}

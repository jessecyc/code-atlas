/**
 * Calls of database libraries that build a query instead of writing SQL: Supabase, Firestore, Drizzle, the MongoDB
 * driver, Prisma behind another name, and rows of a Mongoose or Sequelize model. This pass only recognises the shape of
 * a call; stores.ts keeps it when the object really comes from that library.
 */
import ts from 'typescript';
import type { StoreSite } from './linkTypes.js';
import { packageSpec } from './resolve.js';
import type { JsExtractor } from './typescript.js';
import { exprPath, literalText, unwrap, type Scope } from './tsUtil.js';

type Found = Pick<StoreSite, 'kind' | 'target' | 'operation' | 'via' | 'client' | 'sure'>;

/** `db.select().from(notes).where(...)`: path "db", calls select, from, where */
interface Chain {
  path: string;
  calls: { name: string; args: ts.NodeArray<ts.Expression> }[];
}

const MONGO_WRITE = /^(insertOne|insertMany|updateOne|updateMany|deleteOne|deleteMany|replaceOne|findOneAnd\w+|bulkWrite)$/;
const MONGO_READ = /^(find|findOne|aggregate|countDocuments|distinct|estimatedDocumentCount)$/;
const FIRESTORE_WRITE = /^(add|set|update|delete|create)$/;
const FIRESTORE_READ = /^(get|onSnapshot|count|listDocuments)$/;
/** functions of "firebase/firestore" and "firebase/database" */
const FIREBASE_WRITE = /^(addDoc|setDoc|updateDoc|deleteDoc|set|push|update|remove|runTransaction)$/;
const FIREBASE_READ = /^(getDoc|getDocs|getDocFromServer|getDocsFromServer|getCountFromServer|onSnapshot|get|onValue|onChildAdded)$/;
const FIREBASE_STORE = /^@?firebase\/(firestore|database)(\/lite)?$/;
/** these stand for a collection or something in it; `query` and `where` narrow it down */
const COLLECTION = /^(collection|collectionGroup|doc|ref|child|query)$/;
const PRISMA_READ = /^(findMany|findUnique|findFirst|findUniqueOrThrow|findFirstOrThrow|count|aggregate|groupBy)$/;
const PRISMA_WRITE = /^(create|createMany|createManyAndReturn|update|updateMany|upsert|delete|deleteMany)$/;
const JOIN = /^(inner|left|right|full|cross)Join$/;

/** methods of a model that give one of its rows or several of them */
const GIVES_ROWS = /^(create|find\w*|build|upsert|where)$/;
const ROW_WRITE = /^(save|remove|deleteOne|updateOne|destroy|update|increment|decrement)$/;

export class JsStores {
  /** variable -> name of the collection it stands for */
  private readonly collections = new Map<string, string>();
  /** variable -> model its value is a row of */
  private readonly rows = new Map<string, string>();

  constructor(private readonly x: JsExtractor) {}

  /** Names are known before the calls that use them are read. */
  onDeclaration(name: string, init: ts.Expression): void {
    const collection = this.collectionOf(init);
    if (collection) this.collections.set(name, collection);
    const model = this.modelOf(init);
    if (model) this.rows.set(name, model);
  }

  /** `goal` after `const goal = await Goal.findById(id)` -> "Goal" */
  modelOfRow(name: string, method: string): string | null {
    return ROW_WRITE.test(method) ? (this.rows.get(name) ?? null) : null;
  }

  onCall(node: ts.CallExpression, callee: string, scope: Scope): void {
    if (continues(node)) return; // the last call of a chain sees all of it
    const chain = chainOf(node);
    const found = chain ? this.inChain(chain) : this.firebaseFunction(node);
    for (const f of found) {
      this.x.link.storeSites.push({ ...f, line: this.x.lineOf(node), callee, scope: scope.sym });
    }
  }

  private inChain(chain: Chain): Found[] {
    return this.supabase(chain) ?? this.drizzle(chain) ?? this.collectionCall(chain) ?? this.prisma(chain) ?? [];
  }

  /** supabase.from('todos').insert({...}) */
  private supabase({ path, calls }: Chain): Found[] | null {
    const at = calls.findIndex((c) => c.name === 'from');
    if (at < 0 || /\.storage$/.test(path)) return null;
    const rest = calls.slice(at + 1).map((c) => c.name);
    const write = rest.find((n) => /^(insert|upsert|update|delete)$/.test(n));
    if (!write && !rest.includes('select')) return null;
    return [{ kind: write ? 'write' : 'read', target: literalText(calls[at].args[0]), operation: write ?? 'select', via: 'supabase', client: at ? `${path}.${calls[0].name}(...)` : path, sure: /supabase/i.test(path) }];
  }

  /** db.insert(notes).values({...}) · db.select().from(notes) · db.query.notes.findMany() */
  private drizzle({ path, calls }: Chain): Found[] | null {
    const [first] = calls;
    const table = (e: ts.Expression | undefined): string | null => {
      const u = e && unwrap(e);
      return u && (ts.isIdentifier(u) || ts.isPropertyAccessExpression(u)) ? exprPath(u).split('.').pop()! : null;
    };
    const queried = /^(.+)\.query\.(\w+)$/.exec(path);
    if (queried && /^find(Many|First)$/.test(first.name)) return [{ kind: 'read', target: queried[2], operation: first.name, via: 'drizzle', client: queried[1], sure: false }];
    if (/^(insert|update|delete)$/.test(first.name) && first.args.length === 1 && table(first.args[0])) {
      return [{ kind: 'write', target: table(first.args[0]), operation: first.name, via: 'drizzle', client: path, sure: false }];
    }
    if (!/^select(Distinct(On)?)?$/.test(first.name)) return null;
    const read = calls.filter((c) => c.name === 'from' || JOIN.test(c.name)).map((c) => table(c.args[0]));
    return read.filter((t) => t !== null).map((target) => ({ kind: 'read', target, operation: 'select', via: 'drizzle', client: path, sure: false }));
  }

  /** db.collection('tasks').insertOne({...}), also through `const tasks = db.collection('tasks')` */
  private collectionCall({ path, calls }: Chain): Found[] | null {
    const at = calls.findIndex((c) => c.name === 'collection' && literalText(c.args[0]) !== null);
    const target = at < 0 ? this.collections.get(path) : literalText(calls[at].args[0]);
    if (!target) return null;
    const rest = calls.slice(at + 1).map((c) => c.name);
    const mongo = rest.find((n) => MONGO_WRITE.test(n) || MONGO_READ.test(n));
    if (mongo) return [{ kind: MONGO_WRITE.test(mongo) ? 'write' : 'read', target, operation: mongo, via: 'mongodb', client: path, sure: true }];
    const operation = rest.find((n) => FIRESTORE_WRITE.test(n)) ?? rest.find((n) => FIRESTORE_READ.test(n));
    return operation ? [{ kind: FIRESTORE_WRITE.test(operation) ? 'write' : 'read', target, operation, via: 'firestore', client: path, sure: rest.includes('doc') || operation === 'onSnapshot' }] : null;
  }

  /** ctx.db.post.findMany(): the client has another name, or is handed in */
  private prisma({ path, calls: [first] }: Chain): Found[] | null {
    const cut = path.lastIndexOf('.');
    if (cut < 0 || !(PRISMA_READ.test(first.name) || PRISMA_WRITE.test(first.name))) return null;
    return [{ kind: PRISMA_READ.test(first.name) ? 'read' : 'write', target: path.slice(cut + 1), operation: first.name, via: 'prisma', client: path.slice(0, cut), sure: false }];
  }

  /** addDoc(collection(db, 'items'), {...}) */
  private firebaseFunction(node: ts.CallExpression): Found[] {
    const ex = unwrap(node.expression);
    const binding = ts.isIdentifier(ex) ? this.x.link.bindings.get(ex.text) : undefined;
    if (!binding || !FIREBASE_STORE.test(packageSpec(binding.specifier))) return [];
    const operation = binding.imported;
    const kind = FIREBASE_WRITE.test(operation) ? 'write' : FIREBASE_READ.test(operation) ? 'read' : null;
    return kind ? [{ kind, target: this.collectionOf(node.arguments[0]), operation, via: 'firestore', client: '', sure: true }] : [];
  }

  /** `collection(db, 'items')`, `doc(db, 'items', id)`, `query(items, ...)`, `db.collection('items').doc(id)` */
  private collectionOf(e0: ts.Expression | undefined): string | null {
    const e = e0 && unwrap(e0);
    if (!e) return null;
    if (ts.isIdentifier(e)) return this.collections.get(e.text) ?? null;
    if (!ts.isCallExpression(e)) return null;
    const callee = unwrap(e.expression);
    if (ts.isIdentifier(callee)) {
      const binding = this.x.link.bindings.get(callee.text);
      if (!binding || !FIREBASE_STORE.test(packageSpec(binding.specifier)) || !COLLECTION.test(binding.imported)) return null;
      const named = e.arguments.map((a) => literalText(a)).find((t) => t !== null);
      return named?.split('/')[0] ?? this.collectionOf(e.arguments[0]);
    }
    const chain = chainOf(e);
    const at = chain?.calls.findIndex((c) => c.name === 'collection') ?? -1;
    // what a finished query hands back is no longer the collection
    if (!chain || at < 0 || chain.calls.slice(at + 1).some((c) => !/^(doc|where|orderBy|limit|collection)$/.test(c.name))) return null;
    return literalText(chain.calls[at].args[0]);
  }

  /** `new Goal({...})`, `await Goal.findById(id)` */
  private modelOf(e0: ts.Expression): string | null {
    const e = unwrap(e0);
    if (ts.isNewExpression(e)) return ts.isIdentifier(e.expression) && /^[A-Z]/.test(e.expression.text) ? e.expression.text : null;
    if (!ts.isCallExpression(e)) return null;
    const chain = chainOf(e);
    return chain && /^[A-Z]\w*$/.test(chain.path) && GIVES_ROWS.test(chain.calls[0].name) ? chain.path : null;
  }
}

/** the result of this call is used for the next one: `a.b(x)` in `a.b(x).c(y)` */
function continues(node: ts.CallExpression): boolean {
  let at: ts.Node = node;
  while (ts.isParenthesizedExpression(at.parent) || ts.isNonNullExpression(at.parent)) at = at.parent;
  return ts.isPropertyAccessExpression(at.parent) && at.parent.expression === at && ts.isCallExpression(at.parent.parent) && at.parent.parent.expression === at.parent;
}

function chainOf(node: ts.CallExpression): Chain | null {
  const calls: Chain['calls'] = [];
  let at: ts.Expression = node;
  while (ts.isCallExpression(at)) {
    const callee = unwrap(at.expression);
    if (!ts.isPropertyAccessExpression(callee)) return null;
    calls.unshift({ name: callee.name.text, args: at.arguments });
    at = unwrap(callee.expression);
  }
  return { path: exprPath(at), calls };
}

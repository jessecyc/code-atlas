"""CodeAtlas parse-only Python fact extractor.

Reads a JSON array ``[{"path": str, "content": str}, ...]`` from stdin and
writes a JSON array of per-file fact objects to stdout.

SAFETY: this script uses ONLY the standard-library ``ast`` module to *parse*
source text. Analyzed code is never imported, compiled to bytecode, executed
or evaluated. It must be run in isolated mode (``python -I``) so neither the
current directory nor PYTHON* environment variables influence it.

Compatible with Python >= 3.8.
"""
import ast
import json
import re
import sys

MAX_TEXT = 120
SQL_RE = re.compile(r"^\s*(?:--[^\n]*\n\s*)*(SELECT|INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER|WITH|PRAGMA|TRUNCATE|MERGE|UPSERT|BEGIN|COMMIT)\b", re.I)
ROUTE_ATTRS = {"get", "post", "put", "patch", "delete", "head", "options", "route", "api_route", "websocket"}
HTTP_LIB_METHODS = {"get", "post", "put", "patch", "delete", "head", "options", "request", "stream"}
REDIS_READ = {"get", "mget", "hget", "hgetall", "hmget", "exists", "keys", "scan", "lrange", "llen", "smembers", "sismember", "scard", "zrange", "zrangebyscore", "zscore", "zcard", "ttl", "hexists", "hkeys", "hvals", "xread", "xrange"}
REDIS_WRITE = {"set", "setex", "setnx", "mset", "delete", "unlink", "hset", "hmset", "hdel", "hincrby", "incr", "incrby", "decr", "decrby", "expire", "sadd", "srem", "zadd", "zrem", "zincrby", "xadd", "append", "getdel", "flushall", "flushdb", "rpoplpush", "ltrim", "lrem", "lset"}
REDIS_PUSH = {"lpush", "rpush"}
REDIS_POP = {"blpop", "brpop", "lpop", "rpop", "brpoplpush", "blmove"}
MONGO_OPS = {"insert_one", "insert_many", "find", "find_one", "update_one", "update_many", "delete_one", "delete_many", "replace_one", "aggregate", "count_documents", "bulk_write", "find_one_and_update", "find_one_and_delete", "find_one_and_replace", "distinct"}
DJANGO_READ = {"filter", "get", "all", "exclude", "count", "first", "last", "exists", "values", "values_list", "order_by", "annotate", "aggregate", "select_related", "prefetch_related", "in_bulk", "iterator", "latest", "earliest", "raw"}
DJANGO_WRITE = {"create", "update", "delete", "get_or_create", "update_or_create", "bulk_create", "bulk_update"}
PANDAS_READ = re.compile(r"^read_(csv|parquet|json|excel|sql|sql_query|sql_table|feather|pickle|table|html|xml|orc|hdf|fwf|ndjson|ipc|avro|delta)$")
PANDAS_WRITE = re.compile(r"^(to|write)_(csv|parquet|json|excel|sql|feather|pickle|hdf|orc|xml|ndjson|ipc|avro|delta|database)$")
STATUS_NAME = re.compile(r"HTTP_(\d{3})_")


def collapse(s, maxlen=MAX_TEXT):
    s = " ".join(str(s).split())
    return s if len(s) <= maxlen else s[: max(1, maxlen - 1)] + "…"


def first_para(doc):
    if not doc:
        return None
    parts = [p.strip() for p in re.split(r"\n\s*\n", doc.strip()) if p.strip()]
    return collapse(parts[0], 400) if parts else None


def dotted(node):
    """Dotted access path: a.b.c, a.b(...).c, a[...]; None for other expressions."""
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        base = dotted(node.value)
        return None if base is None else base + "." + node.attr
    if isinstance(node, ast.Call):
        base = dotted(node.func)
        return None if base is None else base + "(...)"
    if isinstance(node, ast.Subscript):
        base = dotted(node.value)
        return None if base is None else base + "[...]"
    return None


def root_name(node):
    while isinstance(node, (ast.Attribute, ast.Call, ast.Subscript)):
        node = node.func if isinstance(node, ast.Call) else node.value
    return node.id if isinstance(node, ast.Name) else None


def const_str(node):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    return None


def kw(call, name):
    for k in call.keywords:
        if k.arg == name:
            return k.value
    return None


def is_upper_const(name):
    return bool(re.match(r"^_?[A-Z][A-Z0-9_]*$", name))


class Scope(object):
    __slots__ = ("qname", "kind", "params", "ann", "sym", "cls")

    def __init__(self, qname, kind, params=None, ann=None, sym=None, cls=None):
        self.qname = qname
        self.kind = kind
        self.params = params or set()
        self.ann = ann or {}
        self.sym = sym
        self.cls = cls


class Extractor(object):
    def __init__(self, path, src):
        self.path = path
        self.src = src
        self.lines = src.split("\n")
        self.out = {
            "path": path, "ok": True, "error": None, "moduleDoc": None, "isMain": False, "mainCalls": [],
            "allNames": None, "imports": [], "symbols": [], "moduleVars": [], "constants": {},
            "classBases": {}, "classFields": {}, "instances": [], "calls": [], "routes": [], "mounts": [],
            "http": [], "data": [], "cli": [], "jobs": [], "messaging": [], "ai": [], "env": [],
            "branches": [], "errors": [], "dynamic": [], "airflow": [], "langgraph": [],
            "conditionals": [], "tryRegions": [],
        }
        self.scopes = [Scope("", "module")]
        self.imported = set()      # top-level module names imported by the file
        self.aliases = {}          # local alias -> full module path (import numpy as np -> numpy)
        self.from_names = {}       # local name -> "module.name" for from-imports
        self.origins = {}          # var -> kind
        self.origin_detail = {}    # var -> detail (prefix, name)
        self.routers = {}          # var -> {framework, prefix, overridable}
        self.consts = {}
        self.awaited = set()
        self.type_checking = 0
        self.dag_stack = []
        self.dags = []
        self.task_vars = {}        # var -> task id
        self.taskflow = {}         # function name -> (dag index, task id)
        self.graphs = {}           # var -> langgraph dict
        self.compiled_graphs = set()
        self.subparsers = {}       # var -> dest
        self.subcommands = {}      # var -> cli entry
        self.cli_by_name = {}
        self.typer_apps = set()
        self.celery_apps = set()
        self.all_names = None
        self.module_vars = set()
        self.argparse_seen = False
        self.taskflow_dags = {}    # @dag function name -> dag entry
        self.elif_nodes = set()    # ids of If nodes that are `elif` links of an already-emitted chain

    # ------------------------------------------------------------------ text
    def seg(self, node, maxlen=MAX_TEXT):
        try:
            l0, c0, l1, c1 = node.lineno, node.col_offset, node.end_lineno, node.end_col_offset
        except AttributeError:
            return collapse(node.__class__.__name__, maxlen)
        if l1 is None:
            return collapse(node.__class__.__name__, maxlen)
        if l0 < 1 or l0 > len(self.lines) or l1 > len(self.lines):
            return collapse(node.__class__.__name__, maxlen)
        if l1 - l0 > 40:
            l1 = l0 + 40
            c1 = None
        if l0 == l1:
            b = self.lines[l0 - 1].encode("utf-8")
            text = b[c0:c1].decode("utf-8", "replace")
        else:
            parts = [self.lines[l0 - 1].encode("utf-8")[c0:].decode("utf-8", "replace")]
            parts.extend(self.lines[l0:l1 - 1])
            last = self.lines[l1 - 1].encode("utf-8")
            parts.append((last[:c1] if c1 is not None else last).decode("utf-8", "replace"))
            text = "\n".join(parts)
        return collapse(text, maxlen)

    def strval(self, node):
        """URL/path-shaped text: literals, f-strings keep {expr}, known constants inlined. None when no literal part."""
        if node is None:
            return None
        res = self._render(node)
        if res is None or not res[1]:
            return None
        return res[0]

    def _render(self, node):
        s = const_str(node)
        if s is not None:
            return (s, True)
        if isinstance(node, ast.JoinedStr):
            text, lit = "", False
            for v in node.values:
                if isinstance(v, ast.Constant):
                    text += str(v.value)
                    lit = lit or bool(v.value)
                elif isinstance(v, ast.FormattedValue):
                    inner = v.value
                    if isinstance(inner, ast.Name) and inner.id in self.consts:
                        text += self.consts[inner.id]
                        lit = True
                    else:
                        text += "{" + self.seg(inner, 60) + "}"
            return (text, lit)
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
            l = self._render(node.left) or ("{" + self.seg(node.left, 60) + "}", False)
            r = self._render(node.right) or ("{" + self.seg(node.right, 60) + "}", False)
            return (l[0] + r[0], l[1] or r[1])
        if isinstance(node, ast.Name):
            if node.id in self.consts:
                return (self.consts[node.id], True)
            return ("{" + node.id + "}", False)
        if isinstance(node, ast.Call):
            d = dotted(node.func) or ""
            if d.endswith(".format") and isinstance(node.func, ast.Attribute):
                return self._render(node.func.value)
            if d in ("os.path.join", "path.join", "join", "Path", "pathlib.Path") and node.args:
                parts = [self._render(a) or ("{" + self.seg(a, 40) + "}", False) for a in node.args]
                return ("/".join(p[0] for p in parts), any(p[1] for p in parts))
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Div):
            # pathlib: DATA_DIR / "tasks.json"
            l = self._render(node.left) or ("{" + self.seg(node.left, 40) + "}", False)
            r = self._render(node.right) or ("{" + self.seg(node.right, 40) + "}", False)
            return (l[0] + "/" + r[0], l[1] or r[1])
        if isinstance(node, ast.Attribute):
            return ("{" + (dotted(node) or self.seg(node, 40)) + "}", False)
        return None

    # ------------------------------------------------------------------ scope helpers
    @property
    def scope(self):
        return self.scopes[-1]

    def sym_scope(self):
        """qualified name of the nearest enclosing symbol, None at module level"""
        for s in reversed(self.scopes):
            if s.sym is not None:
                return s.qname
        return None

    def in_function(self):
        return any(s.kind == "function" for s in self.scopes)

    def enclosing_class(self):
        for s in reversed(self.scopes):
            if s.kind == "class":
                return s.qname
            if s.cls:
                return s.cls
        return None

    def qualify(self, name):
        for s in reversed(self.scopes):
            if s.sym is not None:
                return s.qname + "." + name
        return name

    def uses(self, *mods):
        return any(m in self.imported for m in mods)

    def module_of(self, local):
        """full module/attr path a local alias refers to (np -> numpy, read_csv -> pandas.read_csv)"""
        if local in self.aliases:
            return self.aliases[local]
        if local in self.from_names:
            return self.from_names[local]
        return local

    def canon(self, d):
        """canonical dotted name with the first segment expanded through import aliases"""
        if not d:
            return d
        head, _, rest = d.partition(".")
        full = self.module_of(head)
        return full + ("." + rest if rest else "")

    # ------------------------------------------------------------------ main
    def run(self):
        tree = ast.parse(self.src, filename=self.path, type_comments=False)
        doc = ast.get_docstring(tree)
        if doc:
            self.out["moduleDoc"] = first_para(doc)
        else:
            self.out["moduleDoc"] = self.leading_comment()
        # pass 0: module-level constants and __all__
        for st in tree.body:
            if isinstance(st, ast.Assign) and len(st.targets) == 1 and isinstance(st.targets[0], ast.Name):
                name = st.targets[0].id
                s = const_str(st.value)
                if s is None and isinstance(st.value, ast.JoinedStr):
                    s = self.strval(st.value)
                    if s is not None and "{" in s:
                        s = None
                if s is not None:
                    self.consts[name] = s
                if name == "__all__" and isinstance(st.value, (ast.List, ast.Tuple)):
                    self.all_names = [const_str(e) for e in st.value.elts if const_str(e)]
            elif isinstance(st, ast.AnnAssign) and isinstance(st.target, ast.Name) and st.value is not None:
                s = const_str(st.value)
                if s is not None:
                    self.consts[st.target.id] = s
        self.out["constants"] = dict(self.consts)
        self.out["allNames"] = self.all_names
        for st in tree.body:
            self.visit(st)
        self.out["moduleVars"] = sorted(self.module_vars)
        for d in self.dags:
            self.out["airflow"].append(d)
        for g in self.graphs.values():
            self.out["langgraph"].append(g)
        return self.out

    def leading_comment(self):
        block = []
        started = False
        for line in self.lines[:60]:
            t = line.strip()
            if not started and (t.startswith("#!") or re.match(r"#.*coding[:=]", t)):
                continue
            if t.startswith("#"):
                started = True
                block.append(t.lstrip("#").strip())
            elif not t and not started:
                continue
            else:
                break
        text = "\n".join(block)
        if re.search(r"copyright|license|spdx", text[:200], re.I):
            return None
        return first_para(text)

    # ------------------------------------------------------------------ visitor
    def visit(self, node):
        m = getattr(self, "v_" + node.__class__.__name__, None)
        if m is not None:
            m(node)
        else:
            self.generic(node)

    def generic(self, node):
        for child in ast.iter_child_nodes(node):
            self.visit(child)

    # imports
    def v_Import(self, node):
        for a in node.names:
            top = a.name.split(".")[0]
            self.imported.add(top)
            self.imported.add(a.name)
            if a.asname:
                self.aliases[a.asname] = a.name
            self.out["imports"].append({"module": a.name, "level": 0, "names": [[a.name, a.asname]], "line": node.lineno,
                                        "kind": "import", "dynamic": False, "typeOnly": self.type_checking > 0})

    def v_ImportFrom(self, node):
        mod = node.module or ""
        if node.level == 0 and mod:
            self.imported.add(mod.split(".")[0])
            self.imported.add(mod)
        for a in node.names:
            local = a.asname or a.name
            self.from_names[local] = (mod + "." + a.name) if mod else a.name
        self.out["imports"].append({"module": mod, "level": node.level or 0, "names": [[a.name, a.asname] for a in node.names],
                                    "line": node.lineno, "kind": "from-import", "dynamic": False, "typeOnly": self.type_checking > 0})

    # definitions
    def add_symbol(self, node, name, qname, kind, signature=None, doc=None, is_async=False, exported=None):
        parent = self.sym_scope()
        if exported is None:
            exported = self.is_exported(name)
        sym = {"name": name, "qname": qname, "kind": kind, "line": node.lineno,
               "endLine": getattr(node, "end_lineno", None) or node.lineno,
               "signature": signature, "doc": first_para(doc) if doc else None, "isAsync": bool(is_async),
               "parent": parent, "exported": bool(exported)}
        self.out["symbols"].append(sym)
        return sym

    def is_exported(self, name):
        if self.sym_scope() is not None:
            cls = self.scope
            parent_exported = True
            if cls.kind == "class" and cls.sym is not None:
                parent_exported = cls.sym["exported"]
            return parent_exported and not name.startswith("_") and cls.kind == "class"
        if name.startswith("_"):
            return False
        if self.all_names is not None:
            return name in self.all_names
        return True

    def format_args(self, args):
        parts = []
        posonly = list(getattr(args, "posonlyargs", []) or [])
        pos = posonly + list(args.args)
        defaults = [None] * (len(pos) - len(args.defaults)) + list(args.defaults)
        for a, d in zip(pos, defaults):
            t = a.arg
            if a.annotation is not None:
                t += ": " + self.seg(a.annotation, 50)
            if d is not None:
                t += "=" + self.seg(d, 40)
            parts.append(t)
        if args.vararg:
            parts.append("*" + args.vararg.arg)
        elif args.kwonlyargs:
            parts.append("*")
        for a, d in zip(args.kwonlyargs, args.kw_defaults):
            t = a.arg
            if a.annotation is not None:
                t += ": " + self.seg(a.annotation, 50)
            if d is not None:
                t += "=" + self.seg(d, 40)
            parts.append(t)
        if args.kwarg:
            parts.append("**" + args.kwarg.arg)
        return ", ".join(parts)

    def param_info(self, args):
        names, ann, depends = set(), {}, []
        posonly = list(getattr(args, "posonlyargs", []) or [])
        allargs = posonly + list(args.args) + list(args.kwonlyargs)
        if args.vararg:
            names.add(args.vararg.arg)
        if args.kwarg:
            names.add(args.kwarg.arg)
        defaults = [None] * (len(posonly + list(args.args)) - len(args.defaults)) + list(args.defaults) + list(args.kw_defaults)
        for a, d in zip(allargs, defaults):
            names.add(a.arg)
            t = self.type_name(a.annotation)
            if t:
                ann[a.arg] = t
            if isinstance(d, ast.Call) and (dotted(d.func) or "").split(".")[-1] in ("Depends", "Security"):
                depends.append(self.seg(d, 60))
            if isinstance(a.annotation, ast.Subscript) and (dotted(a.annotation.value) or "").endswith("Annotated"):
                for e in ast.walk(a.annotation):
                    if isinstance(e, ast.Call) and (dotted(e.func) or "").split(".")[-1] in ("Depends", "Security"):
                        depends.append(self.seg(e, 60))
        return names, ann, depends

    def type_name(self, ann):
        if ann is None:
            return None
        if isinstance(ann, ast.Subscript):
            base = dotted(ann.value) or ""
            if base.split(".")[-1] in ("Optional", "Annotated"):
                inner = ann.slice
                if hasattr(ast, "Index") and isinstance(inner, getattr(ast, "Index")):
                    inner = inner.value
                if isinstance(inner, ast.Tuple) and inner.elts:
                    inner = inner.elts[0]
                return self.type_name(inner)
            return None
        if isinstance(ann, ast.Constant) and isinstance(ann.value, str) and re.match(r"^[A-Za-z_][\w.]*$", ann.value):
            return ann.value
        d = dotted(ann)
        if d and "(" not in d and "[" not in d and d not in ("str", "int", "float", "bool", "dict", "list", "Any", "None", "bytes"):
            return d
        return None

    def v_ClassDef(self, node):
        for dec in node.decorator_list:
            self.visit(dec)
        for b in node.bases:
            self.visit(b)
        qname = self.qualify(node.name)
        bases = [dotted(b) or self.seg(b, 60) for b in node.bases]
        sig = "(" + ", ".join(bases) + ")" if bases else None
        sym = self.add_symbol(node, node.name, qname, "class", signature=sig, doc=ast.get_docstring(node))
        if bases:
            self.out["classBases"][qname] = bases
        if not self.in_function() and self.sym_scope() is None:
            self.module_vars.add(node.name)
        self.scopes.append(Scope(qname, "class", sym=sym))
        for st in node.body:
            # class-level annotated fields: repo: TaskRepo
            if isinstance(st, ast.AnnAssign) and isinstance(st.target, ast.Name):
                t = self.type_name(st.annotation)
                if t:
                    self.out["classFields"].setdefault(qname, {})[st.target.id] = t
            self.visit(st)
        self.scopes.pop()

    def v_FunctionDef(self, node, is_async=False):
        parent = self.scope
        kind = "method" if parent.kind == "class" else "function"
        qname = self.qualify(node.name)
        names, ann, depends = self.param_info(node.args)
        sig = "(" + self.format_args(node.args) + ")"
        if node.returns is not None:
            sig += " -> " + self.seg(node.returns, 60)
        sym = self.add_symbol(node, node.name, qname, kind, signature=collapse(sig, 200), doc=ast.get_docstring(node), is_async=is_async)
        if parent.kind == "module" and not self.in_function():
            self.module_vars.add(node.name)
        for d in node.args.defaults + [x for x in node.args.kw_defaults if x is not None]:
            self.visit(d)
        for dec in node.decorator_list:
            self.visit(dec)
        self.decorators(node, qname, depends)
        for p, t in ann.items():
            if p not in ("self", "cls"):
                self.out["instances"].append([qname, p, t])
        cls = parent.qname if parent.kind == "class" else self.enclosing_class()
        pushed_dag = False
        if node.name in self.taskflow_dags:
            self.dag_stack.append(self.taskflow_dags[node.name])
            pushed_dag = True
        self.scopes.append(Scope(qname, "function", params=names | self.closure_params(), ann=ann, sym=sym, cls=cls))
        for st in node.body:
            self.visit(st)
        self.scopes.pop()
        if pushed_dag:
            self.dag_stack.pop()

    def v_AsyncFunctionDef(self, node):
        self.v_FunctionDef(node, is_async=True)

    def closure_params(self):
        out = set()
        for s in self.scopes:
            if s.kind == "function":
                out |= s.params
        return out

    def v_Lambda(self, node):
        names, ann, _ = self.param_info(node.args)
        cur = self.scope
        self.scopes.append(Scope(cur.qname, "function", params=names | self.closure_params(), ann={}, sym=None, cls=cur.cls))
        self.visit(node.body)
        self.scopes.pop()

    # decorators: routes, CLI, jobs
    def decorators(self, node, qname, depends):
        decs = node.decorator_list
        other = []
        for dec in decs:
            d = dotted(dec.func if isinstance(dec, ast.Call) else dec) or ""
            if not self.route_decorator(dec, d, node, qname, depends, decs):
                other.append(d)
        for dec in decs:
            d = dotted(dec.func if isinstance(dec, ast.Call) else dec) or ""
            parts = d.split(".")
            attr, recv = parts[-1], ".".join(parts[:-1])
            call = dec if isinstance(dec, ast.Call) else None
            canon = self.canon(d)
            # click / typer commands
            if attr in ("command", "group") and (recv == "click" or recv in self.typer_apps or (self.uses("click", "typer") and recv)):
                name = None
                if call is not None and call.args:
                    name = const_str(call.args[0])
                if call is not None and not name:
                    name = const_str(kw(call, "name"))
                fw = "typer" if (recv in self.typer_apps or (self.uses("typer") and not self.uses("click"))) else "click"
                if not name:
                    name = node.name.replace("_", "-")
                self.out["cli"].append({"name": name, "framework": fw, "handler": qname, "line": dec.lineno})
            # celery tasks
            elif (attr == "task" and (recv in self.celery_apps or recv in ("app", "celery", "celery_app") and self.uses("celery"))) or attr == "shared_task" or canon.endswith("celery.shared_task"):
                name = const_str(kw(call, "name")) if call is not None else None
                name = name or node.name
                self.out["jobs"].append({"name": name, "schedule": None, "framework": "celery", "handler": qname, "line": dec.lineno})
                self.out["messaging"].append({"kind": "consume", "channel": name, "via": "celery", "line": dec.lineno, "scope": qname, "channelIdent": None, "handler": None})
            # airflow TaskFlow
            elif self.uses("airflow") and (attr == "dag" or canon.endswith("decorators.dag")) and not recv.endswith("task"):
                dag_id = (const_str(kw(call, "dag_id")) if call is not None else None) or node.name
                sched = self.schedule_of(call)
                entry = {"dagId": dag_id, "schedule": sched, "line": dec.lineno, "handler": qname, "tasks": [], "deps": []}
                self.dags.append(entry)
                self.taskflow_dags[node.name] = entry
                self.out["jobs"].append({"name": dag_id, "schedule": sched, "framework": "airflow", "handler": qname, "line": dec.lineno})
            elif self.uses("airflow") and (d == "task" or d.startswith("task.") or canon.endswith("decorators.task")):
                task_id = (const_str(kw(call, "task_id")) if call is not None else None) or node.name
                dag = self.dag_stack[-1] if self.dag_stack else None
                if dag is not None:
                    dag["tasks"].append({"taskId": task_id, "callable": qname, "line": node.lineno, "operator": "@" + d})
                self.taskflow[node.name] = task_id
            # apscheduler
            elif attr == "scheduled_job":
                trig = self.seg(call, 100) if call is not None else d
                self.out["jobs"].append({"name": node.name, "schedule": trig, "framework": "apscheduler", "handler": qname, "line": dec.lineno})
            # prefect / dagster
            elif self.uses("prefect") and attr == "flow":
                self.out["jobs"].append({"name": (const_str(kw(call, "name")) if call is not None else None) or node.name, "schedule": None, "framework": "prefect", "handler": qname, "line": dec.lineno})
            elif self.uses("dagster") and attr in ("job", "asset", "op", "schedule"):
                sched = const_str(kw(call, "cron_schedule")) if call is not None else None
                self.out["jobs"].append({"name": node.name, "schedule": sched, "framework": "dagster", "handler": qname, "line": dec.lineno})

    def schedule_of(self, call):
        if call is None:
            return None
        for k in ("schedule", "schedule_interval", "timetable"):
            v = kw(call, k)
            if v is not None:
                return self.strval(v) or self.seg(v, 80)
        return None

    def route_decorator(self, dec, d, node, qname, depends, decs):
        if not isinstance(dec, ast.Call):
            return False
        parts = d.split(".")
        attr = parts[-1]
        recv = ".".join(parts[:-1])
        if attr not in ROUTE_ATTRS or not recv:
            return False
        path_node = dec.args[0] if dec.args else kw(dec, "path") or kw(dec, "rule")
        raw = self.strval(path_node) if path_node is not None else None
        if raw is None:
            return False
        rinfo = self.routers.get(recv)
        if rinfo is None:
            web = self.uses("fastapi", "flask", "aiohttp", "starlette", "quart", "sanic", "litestar", "bottle")
            if not web and not re.match(r"^(app|router|api|bp|blueprint|routes|\w+_router|\w+_bp|\w+_blueprint|\w+_app|server)$", recv):
                return False
            fw = "fastapi" if self.uses("fastapi") else "flask" if self.uses("flask", "quart") else "aiohttp" if self.uses("aiohttp") else "other"
            rinfo = {"framework": fw, "prefix": "", "overridable": False}
        methods = []
        if attr in ("route", "api_route"):
            mnode = kw(dec, "methods")
            if isinstance(mnode, (ast.List, ast.Tuple, ast.Set)):
                methods = [const_str(e).upper() for e in mnode.elts if const_str(e)]
            if not methods:
                methods = ["GET"]
        elif attr == "websocket":
            methods = ["WS"]
        else:
            methods = [attr.upper()]
        mw = list(depends)
        deps = kw(dec, "dependencies")
        if isinstance(deps, (ast.List, ast.Tuple)):
            mw.extend(self.seg(e, 60) for e in deps.elts)
        for other in decs:
            if other is dec:
                continue
            od = dotted(other.func if isinstance(other, ast.Call) else other) or ""
            if od.split(".")[-1] not in ROUTE_ATTRS:
                mw.append(od or self.seg(other, 60))
        prefix = rinfo.get("prefix") or ""
        rscope = self.sym_scope() or ""
        for m in methods:
            self.out["routes"].append({
                "method": m, "rawPath": raw, "ownPrefix": prefix, "overridable": bool(rinfo.get("overridable")),
                "handler": qname, "handlerIsSymbol": True, "line": dec.lineno, "framework": rinfo["framework"],
                "routerVar": recv.split(".")[0], "routerScope": rscope if recv.split(".")[0] not in self.module_vars else "",
                "middleware": mw, "handlerText": node.name,
            })
        return True

    # assignments: origins, instances, fields, constants
    def v_Assign(self, node):
        # t1 = PythonOperator(task_id='x') -> remember t1 -> 'x' (Airflow dependency arrows use variables)
        if isinstance(node.value, ast.Call):
            tid = kw(node.value, "task_id")
            if tid is not None:
                for t in node.targets:
                    if isinstance(t, ast.Name):
                        self.task_vars[t.id] = self.strval(tid) or self.seg(tid, 40)
        self.visit(node.value)
        for t in node.targets:
            self.assign_target(t, node.value, node)

    def v_AnnAssign(self, node):
        if node.value is not None:
            self.visit(node.value)
        if isinstance(node.target, ast.Name):
            t = self.type_name(node.annotation)
            scope = self.sym_scope() or ""
            if t and (node.value is None or isinstance(node.value, ast.Call)):
                self.out["instances"].append([scope, node.target.id, t])
        if node.value is not None:
            self.assign_target(node.target, node.value, node)
        elif isinstance(node.target, ast.Name) and self.scope.kind == "module":
            self.module_vars.add(node.target.id)

    def v_AugAssign(self, node):
        self.generic(node)

    def assign_target(self, t, value, node):
        if isinstance(t, (ast.Tuple, ast.List)):
            for e in t.elts:
                if isinstance(e, ast.Name) and self.scope.kind == "module" and not self.in_function():
                    self.module_vars.add(e.id)
            return
        if isinstance(t, ast.Attribute):
            d = dotted(t) or ""
            m = re.match(r"^(self|cls)\.(\w+)$", d)
            cls = self.enclosing_class()
            if m and cls:
                typ = None
                v = value.value if isinstance(value, ast.Await) else value
                if isinstance(v, ast.Call):
                    callee = dotted(v.func) or ""
                    # Repo(...), create_repo(...) (typed through its return annotation), redis.Redis(...), dict()
                    if callee and "(" not in callee and "[" not in callee:
                        typ = callee
                elif isinstance(value, ast.Name) and value.id in self.scope.ann:
                    typ = self.scope.ann[value.id]
                else:
                    typ = self.literal_type(value)
                if typ:
                    self.out["classFields"].setdefault(cls, {})[m.group(2)] = typ
                self.record_origin(d, value)
            if d.endswith("conf.beat_schedule") or d.endswith("beat_schedule"):
                self.celery_beat(value)
            return
        if not isinstance(t, ast.Name):
            return
        name = t.id
        module_level = self.scope.kind == "module" and not self.in_function()
        if module_level:
            self.module_vars.add(name)
            if is_upper_const(name) and self.sym_scope() is None:
                self.add_symbol(node, name, name, "constant", signature=None, doc=None)
        if isinstance(value, ast.Await) and isinstance(value.value, ast.Call):
            value = value.value
        lit = self.literal_type(value)
        if lit:
            # cache = {} / seen = set(): builtin receivers (their .get/.add are never project methods)
            self.out["instances"].append([self.sym_scope() or "", name, lit])
        if isinstance(value, ast.Call):
            callee = dotted(value.func) or ""
            if callee and "(" not in callee and "[" not in callee:
                self.out["instances"].append([self.sym_scope() or "", name, callee])
            # TaskFlow: data = extract()
            if callee in self.taskflow:
                self.task_vars[name] = self.taskflow[callee]
        if isinstance(value, ast.Await) and isinstance(value.value, ast.Call):
            value = value.value
        self.record_origin(name, value)

    def literal_type(self, value):
        if isinstance(value, (ast.Dict, ast.DictComp)):
            return "dict"
        if isinstance(value, (ast.List, ast.ListComp)):
            return "list"
        if isinstance(value, (ast.Set, ast.SetComp)):
            return "set"
        if isinstance(value, ast.Tuple):
            return "tuple"
        return None

    def record_origin(self, name, value):
        if not isinstance(value, ast.Call):
            return
        callee = dotted(value.func) or ""
        canon = self.canon(callee)
        last = callee.split(".")[-1]
        recv = ".".join(callee.split(".")[:-1])
        recv_origin = self.origins.get(recv) or self.origins.get(root_name(value.func) or "")
        o, detail = None, None
        if last == "FastAPI" or canon.endswith("fastapi.FastAPI"):
            o = "router"
            self.routers[name] = {"framework": "fastapi", "prefix": self.strval(kw(value, "root_path")) or "", "overridable": False}
        elif last == "APIRouter":
            o = "router"
            self.routers[name] = {"framework": "fastapi", "prefix": self.strval(kw(value, "prefix")) or "", "overridable": False}
        elif last in ("Flask", "Quart") and self.uses("flask", "quart"):
            o = "router"
            self.routers[name] = {"framework": "flask", "prefix": "", "overridable": False}
        elif last == "Blueprint":
            o = "router"
            self.routers[name] = {"framework": "flask", "prefix": self.strval(kw(value, "url_prefix")) or "", "overridable": True}
        elif last in ("RouteTableDef", "Application") and self.uses("aiohttp"):
            o = "router"
            self.routers[name] = {"framework": "aiohttp", "prefix": "", "overridable": False}
        elif last == "Starlette":
            o = "router"
            self.routers[name] = {"framework": "other", "prefix": "", "overridable": False}
        elif last == "Typer":
            self.typer_apps.add(name)
        elif last == "Celery":
            self.celery_apps.add(name)
        elif last == "ArgumentParser":
            o = "argparse"
        elif last == "add_subparsers":
            self.subparsers[name] = self.strval(kw(value, "dest")) or None
        elif last == "add_parser" and recv in self.subparsers:
            cmd = self.add_subcommand(value)
            if cmd is not None:
                self.subcommands[name] = cmd
        elif last == "KafkaProducer" or (last == "Producer" and self.uses("confluent_kafka")) or last == "AIOKafkaProducer":
            o = "kafka-producer"
        elif last in ("KafkaConsumer", "AIOKafkaConsumer") or (last == "Consumer" and self.uses("confluent_kafka")):
            o = "kafka-consumer"
            for a in value.args:
                s = self.strval(a)
                if s is not None:
                    self.msg("consume", s, "kafka", value)
        elif last in ("BlockingConnection", "SelectConnection") or (last == "connect" and self.uses("aio_pika")):
            o = "amqp-conn"
        elif last == "channel" and recv_origin == "amqp-conn":
            o = "amqp-channel"
        elif canon in ("redis.Redis", "redis.StrictRedis", "redis.from_url", "redis.Redis.from_url", "redis.asyncio.Redis", "redis.asyncio.from_url") or (last in ("Redis", "StrictRedis") and self.uses("redis")):
            o = "redis"
        elif last == "pubsub" and recv_origin == "redis":
            o = "redis-pubsub"
        elif canon in ("requests.Session", "requests.session"):
            o = "http:requests"
        elif canon in ("httpx.Client", "httpx.AsyncClient"):
            o = "http:httpx"
        elif canon == "aiohttp.ClientSession":
            o = "http:aiohttp"
        elif canon.startswith("sqlite3.connect") or (last == "connect" and recv == "sqlite3"):
            o = "sql:sqlite3"
        elif canon.startswith("psycopg2.connect") or canon.startswith("psycopg.connect"):
            o = "sql:psycopg2" if "psycopg2" in canon else "sql:psycopg"
        elif last in ("connect",) and self.uses("pymysql", "mysql"):
            o = "sql:mysql"
        elif last == "cursor" and recv_origin and recv_origin.startswith("sql:"):
            o = recv_origin
        elif last in ("create_engine", "create_async_engine"):
            o = "sql:sqlalchemy"
        elif last in ("Session", "sessionmaker", "SessionLocal", "AsyncSession", "scoped_session") and self.uses("sqlalchemy", "sqlmodel"):
            o = "sqlalchemy-session"
        elif last in ("MongoClient", "AsyncIOMotorClient"):
            o = "mongo"
        elif last == "StateGraph" or last == "MessageGraph":
            self.graphs[name] = {"var": name, "line": value.lineno, "nodes": [], "edges": [], "conditional": []}
        elif last == "compile" and recv in self.graphs:
            self.compiled_graphs.add(name)
        elif last == "DAG" and self.uses("airflow"):
            dag_id = self.strval(value.args[0]) if value.args else None
            dag_id = dag_id or self.strval(kw(value, "dag_id")) or name
            sched = self.schedule_of(value)
            entry = {"dagId": dag_id, "schedule": sched, "line": value.lineno, "handler": None, "tasks": [], "deps": [], "var": name}
            self.dags.append(entry)
            self.out["jobs"].append({"name": dag_id, "schedule": sched, "framework": "airflow", "handler": None, "line": value.lineno})
            o = "dag"
            detail = len(self.dags) - 1
        elif last in ("SentenceTransformer", "CrossEncoder"):
            o = "st-model"
        elif last in ("BackgroundScheduler", "BlockingScheduler", "AsyncIOScheduler"):
            o = "scheduler"
        elif last in ("Anthropic", "AsyncAnthropic", "AnthropicBedrock", "AnthropicVertex"):
            o = "anthropic"
        elif last in ("OpenAI", "AsyncOpenAI", "AzureOpenAI"):
            o = "openai"
        elif last in ("get_or_create_collection", "get_collection", "create_collection") and self.uses("chromadb"):
            o = "chroma-collection"
            detail = self.strval(value.args[0]) if value.args else self.strval(kw(value, "name"))
        elif self.uses("faiss") and last.startswith("Index"):
            o = "faiss-index"
        if o:
            self.origins[name] = o
            if detail is not None:
                self.origin_detail[name] = detail

    def add_subcommand(self, call):
        name = self.strval(call.args[0]) if call.args else self.strval(kw(call, "name"))
        if not name:
            return None
        entry = {"name": name, "framework": "argparse", "handler": None, "line": call.lineno}
        self.out["cli"].append(entry)
        self.cli_by_name[name] = entry
        return entry

    def celery_beat(self, value):
        if not isinstance(value, ast.Dict):
            return
        for k, v in zip(value.keys, value.values):
            name = const_str(k) if k is not None else None
            if not name or not isinstance(v, ast.Dict):
                continue
            task, sched = None, None
            for kk, vv in zip(v.keys, v.values):
                key = const_str(kk) if kk is not None else None
                if key == "task":
                    task = const_str(vv)
                elif key == "schedule":
                    sched = self.seg(vv, 80)
            self.out["jobs"].append({"name": name, "schedule": sched, "framework": "celery-beat", "handler": task.split(".")[-1] if task else None, "line": k.lineno, "handlerIsRef": True})

    def v_With(self, node):
        pushed = 0
        for item in node.items:
            self.visit(item.context_expr)
            ce = item.context_expr
            if isinstance(ce, ast.Call):
                callee = dotted(ce.func) or ""
                if callee.split(".")[-1] == "DAG" and self.uses("airflow"):
                    var = item.optional_vars.id if isinstance(item.optional_vars, ast.Name) else "__with_dag__%d" % ce.lineno
                    self.record_origin(var, ce)
                    if var in self.origins and self.origins[var] == "dag":
                        self.dag_stack.append(self.dags[self.origin_detail[var]])
                        pushed += 1
                    continue
                if isinstance(item.optional_vars, ast.Name):
                    self.record_origin(item.optional_vars.id, ce)
                    callee_last = callee.split(".")[-1]
                    if callee_last[:1].isupper() and "(" not in callee:
                        self.out["instances"].append([self.sym_scope() or "", item.optional_vars.id, callee])
        for st in node.body:
            self.visit(st)
        for _ in range(pushed):
            self.dag_stack.pop()

    v_AsyncWith = v_With

    # control flow
    def v_If(self, node):
        test = node.test
        if self.is_main_guard(test):
            self.out["isMain"] = True
            stem = re.sub(r"\.pyw?$", "", self.path.split("/")[-1])
            self.out["cli"].append({"name": stem, "framework": "__main__", "handler": None, "line": node.lineno})
            for st in node.body:
                for n in ast.walk(st):
                    if isinstance(n, ast.Call):
                        d = dotted(n.func)
                        if d and "(" not in d and d.split(".")[-1] not in ("print", "exit", "basicConfig", "setLevel"):
                            self.out["mainCalls"].append(d)
            for st in node.body + node.orelse:
                self.visit(st)
            return
        if (dotted(test) or "").endswith("TYPE_CHECKING"):
            self.type_checking += 1
            for st in node.body:
                self.visit(st)
            self.type_checking -= 1
            for st in node.orelse:
                self.visit(st)
            return
        self.conditional_chain(node)
        if self.in_function():
            self.branch(node)
        self.argparse_dispatch(node)
        self.generic(node)

    # ------------------------------------------------------------------ conditionals / try regions
    def end_of(self, stmts):
        last = stmts[-1]
        return getattr(last, "end_lineno", None) or last.lineno

    def arm_range(self, stmts):
        return stmts[0].lineno, self.end_of(stmts)

    def exit_of(self, stmts):
        """How a statement list ends when it always leaves the enclosing block (code after the
        conditional does not run after this arm); None otherwise."""
        if not stmts:
            return None
        st = stmts[-1]
        if isinstance(st, ast.Return):
            return "return"
        if isinstance(st, ast.Raise):
            return "throw"
        if isinstance(st, ast.Continue):
            return "continue"
        if isinstance(st, ast.Break):
            return "break"
        # abort(404) / sys.exit(1) raise internally
        if isinstance(st, ast.Expr) and isinstance(st.value, ast.Call) and (dotted(st.value.func) or "").split(".")[-1] in ("abort", "exit", "_exit"):
            return "throw"
        if isinstance(st, ast.If) and st.orelse:
            a, b = self.exit_of(st.body), self.exit_of(st.orelse)
            if a and b:
                return a if a == b else ("return" if "return" in (a, b) else a)
        return None

    def has_call(self, node):
        """evaluating the expression runs a call (calls inside lambda bodies do not run at this point)"""
        if isinstance(node, ast.Call):
            return True
        if isinstance(node, ast.Lambda):
            return False
        return any(self.has_call(c) for c in ast.iter_child_nodes(node))

    def is_elif(self, node):
        line = self.lines[node.lineno - 1] if 0 < node.lineno <= len(self.lines) else ""
        return line.lstrip().startswith("elif")

    def add_conditional(self, kind, line, condition, arms):
        if arms:
            self.out["conditionals"].append({"scope": self.sym_scope(), "kind": kind, "line": line, "condition": condition, "arms": arms})

    def conditional_chain(self, node):
        """if / elif / else chain, emitted once at its head with one arm per branch."""
        if id(node) in self.elif_nodes:
            return
        arms = []
        cur = node
        while cur is not None:
            start, end = self.arm_range(cur.body)
            arms.append({"label": self.seg(cur.test, 120), "start": start, "end": end, "exits": self.exit_of(cur.body)})
            orelse = cur.orelse
            if len(orelse) == 1 and isinstance(orelse[0], ast.If) and self.is_elif(orelse[0]):
                self.elif_nodes.add(id(orelse[0]))
                cur = orelse[0]
            else:
                if orelse:
                    start, end = self.arm_range(orelse)
                    arms.append({"label": "else", "start": start, "end": end, "exits": self.exit_of(orelse)})
                cur = None
        self.add_conditional("if", node.lineno, self.seg(node.test, 120), arms)

    def v_Match(self, node):
        arms = []
        for c in node.cases:
            if not c.body:
                continue
            pat = c.pattern
            wildcard = pat.__class__.__name__ == "MatchAs" and getattr(pat, "pattern", None) is None and getattr(pat, "name", None) is None
            if wildcard and c.guard is None:
                label = "default"
            else:
                label = "case " + self.seg(pat, 80) + ((" if " + self.seg(c.guard, 60)) if c.guard is not None else "")
            start, end = self.arm_range(c.body)
            arms.append({"label": label, "start": start, "end": end, "exits": self.exit_of(c.body)})
        self.add_conditional("match", node.lineno, self.seg(node.subject, 120), arms)
        self.generic(node)

    def v_IfExp(self, node):
        # `a() if cond else b()`: only when an arm does something (value selection alone is not a decision)
        if self.has_call(node.body) or self.has_call(node.orelse):
            self.add_conditional("ternary", node.lineno, self.seg(node.test, 120), [
                {"label": "then", "start": node.body.lineno, "end": getattr(node.body, "end_lineno", None) or node.body.lineno, "exits": None},
                {"label": "else", "start": node.orelse.lineno, "end": getattr(node.orelse, "end_lineno", None) or node.orelse.lineno, "exits": None},
            ])
        self.generic(node)

    def v_BoolOp(self, node):
        # `a and b()` / `a or b()`: later operands only run on one outcome of the first
        rest = node.values[1:]
        if rest and any(self.has_call(v) for v in rest):
            label = "then" if isinstance(node.op, ast.And) else "else"
            self.add_conditional("logical", node.lineno, self.seg(node.values[0], 120), [
                {"label": label, "start": rest[0].lineno, "end": getattr(rest[-1], "end_lineno", None) or rest[-1].lineno, "exits": None},
            ])
        self.generic(node)

    def exc_types(self, t):
        if t is None:
            return []
        elts = t.elts if isinstance(t, ast.Tuple) else [t]
        return [dotted(e) or self.seg(e, 60) for e in elts]

    def finally_line(self, node):
        """line of the `finally:` keyword (the AST only records the first statement of the block)"""
        first = node.finalbody[0].lineno
        prev = [self.end_of(node.body)] + [self.end_of(h.body) for h in node.handlers if h.body] + ([self.end_of(node.orelse)] if node.orelse else [])
        lower = max(prev)
        i = first
        while i > lower:
            if re.match(r"^\s*finally\b", self.lines[i - 1] if i - 1 < len(self.lines) else ""):
                return i
            i -= 1
        return first

    def is_main_guard(self, test):
        if not isinstance(test, ast.Compare) or len(test.comparators) != 1:
            return False
        left, right = test.left, test.comparators[0]
        names = {dotted(left), dotted(right)}
        vals = {const_str(left), const_str(right)}
        return "__name__" in names and "__main__" in vals

    def branch(self, node):
        body = node.body
        exit_stmt = None
        for st in reversed(body):
            if isinstance(st, (ast.Return, ast.Raise, ast.Continue, ast.Break)):
                exit_stmt = st
                break
            # abort(404) / sys.exit(1) raise internally: also an early exit
            if isinstance(st, ast.Expr) and isinstance(st.value, ast.Call) and (dotted(st.value.func) or "").split(".")[-1] in ("abort", "exit", "_exit"):
                exit_stmt = st
                break
        if exit_stmt is None:
            return
        outcome, text = "return", None
        if isinstance(exit_stmt, ast.Expr):
            outcome = "throw"
            text = self.seg(exit_stmt.value, 100)
        elif isinstance(exit_stmt, ast.Return):
            text = "return " + self.seg(exit_stmt.value, 100) if exit_stmt.value is not None else "return"
        elif isinstance(exit_stmt, ast.Raise):
            outcome = "throw"
            text = "raise " + self.seg(exit_stmt.exc, 100) if exit_stmt.exc is not None else "raise"
        else:
            outcome = "continue"
            text = "break" if isinstance(exit_stmt, ast.Break) else "continue"
        code = self.status_code([exit_stmt])
        if code is None:
            code = self.status_code(body)
        entry = {"scope": self.sym_scope(), "condition": self.seg(node.test, 120), "line": node.lineno, "outcome": outcome, "outcomeText": text}
        if code is not None:
            entry["statusCode"] = code
        self.out["branches"].append(entry)

    def status_code(self, stmts):
        for st in stmts:
            for n in ast.walk(st):
                if isinstance(n, ast.Call):
                    d = dotted(n.func) or ""
                    last = d.split(".")[-1]
                    v = kw(n, "status_code") or kw(n, "status") or kw(n, "code")
                    if v is None and last in ("abort", "HTTPException", "HttpError", "HTTPError", "make_response", "JSONResponse", "Response", "jsonify") and n.args:
                        v = n.args[0] if last in ("abort", "HTTPException", "HttpError") else (n.args[1] if len(n.args) > 1 else None)
                    c = self.code_of(v)
                    if c is not None:
                        return c
                if isinstance(n, ast.Return) and isinstance(n.value, ast.Tuple) and len(n.value.elts) >= 2:
                    c = self.code_of(n.value.elts[1])
                    if c is not None:
                        return c
        return None

    def code_of(self, v):
        if v is None:
            return None
        if isinstance(v, ast.Constant) and isinstance(v.value, int) and not isinstance(v.value, bool) and 100 <= v.value <= 599:
            return v.value
        d = dotted(v) or ""
        m = STATUS_NAME.search(d)
        if m:
            return int(m.group(1))
        return None

    def argparse_dispatch(self, node):
        if not self.cli_by_name:
            return
        t = node.test
        if isinstance(t, ast.Compare) and len(t.comparators) == 1 and isinstance(t.ops[0], ast.Eq):
            name = const_str(t.comparators[0]) or const_str(t.left)
            if name in self.cli_by_name and self.cli_by_name[name]["handler"] is None:
                for st in node.body:
                    for n in ast.walk(st):
                        if isinstance(n, ast.Call):
                            d = dotted(n.func)
                            if d and "(" not in d and d.split(".")[-1] not in ("print", "exit", "info", "debug", "warning", "error"):
                                self.cli_by_name[name]["handler"] = d
                                self.cli_by_name[name]["handlerIsRef"] = True
                                return

    def v_Try(self, node):
        scope = self.sym_scope()
        region = {"scope": scope, "tryStart": node.lineno, "tryEnd": self.end_of(node.body), "catches": [], "finally": None}
        for h in node.handlers:
            region["catches"].append({"start": h.lineno, "end": self.end_of(h.body) if h.body else h.lineno, "param": h.name, "types": self.exc_types(h.type)})
        if node.finalbody:
            region["finally"] = {"start": self.finally_line(node), "end": self.end_of(node.finalbody)}
        self.out["tryRegions"].append(region)
        for h in node.handlers:
            typ = self.seg(h.type, 60) if h.type is not None else ""
            name = (" as " + h.name) if h.name else ""
            first = (" -> " + self.seg(h.body[0], 70)) if h.body else ""
            self.out["errors"].append({"scope": scope, "kind": "except", "line": h.lineno, "text": collapse("except " + typ + name + first, 120)})
        if node.finalbody:
            self.out["errors"].append({"scope": scope, "kind": "finally", "line": node.finalbody[0].lineno - 1 if node.finalbody[0].lineno > 1 else node.finalbody[0].lineno,
                                       "text": collapse("finally: " + self.seg(node.finalbody[0], 80), 120)})
        self.generic(node)

    v_TryStar = v_Try

    def v_Raise(self, node):
        self.out["errors"].append({"scope": self.sym_scope(), "kind": "raise", "line": node.lineno,
                                   "text": collapse("raise " + (self.seg(node.exc, 100) if node.exc is not None else ""), 120)})
        self.generic(node)

    def v_Await(self, node):
        if isinstance(node.value, ast.Call):
            self.awaited.add(id(node.value))
        self.generic(node)

    def v_Subscript(self, node):
        d = dotted(node.value) or ""
        if d in ("os.environ", "environ") or self.canon(d) == "os.environ":
            s = self.strval(node.slice if not hasattr(ast, "Index") or not isinstance(node.slice, getattr(ast, "Index")) else node.slice.value)
            if s:
                self.out["env"].append([s, node.lineno])
        self.generic(node)

    def v_Expr(self, node):
        v = node.value
        if isinstance(v, ast.BinOp) and isinstance(v.op, (ast.RShift, ast.LShift)):
            self.airflow_chain(v)
        self.generic(node)

    def v_Return(self, node):
        self.generic(node)

    # ------------------------------------------------------------------ calls
    def callee_text(self, func):
        d = dotted(func)
        if d is not None:
            return d
        if isinstance(func, ast.Attribute):
            base = func.value
            if isinstance(base, ast.Constant):
                b = '""' if isinstance(base.value, str) else repr(base.value)[:20]
            else:
                b = "(...)"
            return b + "." + func.attr
        return self.seg(func, 60)

    def v_Call(self, node):
        callee = dotted(node.func)
        callee_text = self.callee_text(node.func)
        scope = self.sym_scope()
        root = root_name(node.func)
        cur = self.scope
        param_root = bool(root and root in cur.params and root not in cur.ann and root not in ("self", "cls"))
        args_prev = collapse(", ".join([self.seg(a, 60) for a in node.args] + [(k.arg + "=" if k.arg else "**") + self.seg(k.value, 40) for k in node.keywords]), 80)
        arg_texts = [self.strval(a) for a in node.args[:3]]
        mlit = None
        mk = kw(node, "method")
        if mk is not None and const_str(mk):
            mlit = const_str(mk).upper()
        entry = [scope, callee_text, node.lineno, args_prev, id(node) in self.awaited, param_root, arg_texts, mlit, False]
        self.out["calls"].append(entry)
        if callee:
            before = self.fact_count()
            try:
                self.classify(node, callee, scope)
                # calls recognised as an effect (data access, HTTP, messaging, AI, route, job, CLI) are not "unresolved code"
                entry[8] = self.fact_count() != before
            except Exception as exc:  # classification must never break extraction
                self.out["dynamic"].append([node.lineno, "extractor could not classify call %s: %s" % (collapse(callee, 40), collapse(str(exc), 60))])
        elif isinstance(node.func, ast.Subscript):
            self.out["dynamic"].append([node.lineno, "computed call: " + self.seg(node.func, 80) + "(...)"])
        self.generic(node)

    def fact_count(self):
        o = self.out
        return len(o["data"]) + len(o["http"]) + len(o["messaging"]) + len(o["ai"]) + len(o["routes"]) + len(o["mounts"]) + len(o["jobs"]) + len(o["cli"]) + len(o["env"])

    def msg(self, kind, channel, via, node, ident=None, handler=None, scope=None):
        self.out["messaging"].append({"kind": kind, "channel": channel, "via": via, "line": node.lineno,
                                      "scope": scope if scope is not None else self.sym_scope(), "channelIdent": ident, "handler": handler})

    def data(self, kind, target, statement, via, node, sql=None, redis_op=None):
        self.out["data"].append({"kind": kind, "target": target, "statement": statement, "via": via, "line": node.lineno,
                                 "scope": self.sym_scope(), "sql": sql, "redisOp": redis_op})

    def http(self, method, url_node, via, node):
        url = self.strval(url_node)
        ident = dotted(url_node) if url is None and url_node is not None and isinstance(url_node, (ast.Name, ast.Attribute)) else None
        self.out["http"].append({"method": method, "url": url, "via": via, "line": node.lineno, "scope": self.sym_scope(), "urlIdent": ident})

    def ai(self, provider, op, node):
        self.out["ai"].append({"provider": provider, "operation": op, "line": node.lineno, "scope": self.sym_scope()})

    def classify(self, node, callee, scope):
        parts = callee.split(".")
        last = parts[-1]
        recv = ".".join(parts[:-1])
        canon = self.canon(callee)
        croot = canon.split(".")[0]
        args = node.args
        a0 = args[0] if args else None
        origin = self.origins.get(recv) or self.origins.get(root_name(node.func) or "")

        # ---- dynamic constructs
        if callee in ("eval", "exec", "compile"):
            self.out["dynamic"].append([node.lineno, callee + "() runs code built at runtime"])
            return
        if canon in ("importlib.import_module", "__import__") or callee == "__import__":
            s = const_str(a0)
            if s is not None:
                self.out["imports"].append({"module": s, "level": 0, "names": [], "line": node.lineno, "kind": "dynamic", "dynamic": False, "typeOnly": False})
            else:
                self.out["imports"].append({"module": self.seg(a0, 60) if a0 is not None else "", "level": 0, "names": [], "line": node.lineno, "kind": "dynamic", "dynamic": True, "typeOnly": False})
                self.out["dynamic"].append([node.lineno, "module imported by computed name: " + self.seg(node, 80)])
            return
        if callee == "getattr" and len(args) >= 2 and const_str(args[1]) is None:
            self.out["dynamic"].append([node.lineno, "getattr with a computed attribute name: " + self.seg(node, 80)])
            return

        # ---- environment
        if canon in ("os.getenv", "os.environ.get", "os.environ.setdefault", "os.environ.pop") or callee in ("environ.get", "getenv"):
            s = self.strval(a0)
            if s:
                self.out["env"].append([s, node.lineno])
            return

        # ---- HTTP clients
        if croot in ("requests", "httpx") and parts[0] == root_name(node.func) and len(parts) == 2 and last in HTTP_LIB_METHODS:
            if last in ("request", "stream"):
                self.http((const_str(a0) or "").upper() or None, args[1] if len(args) > 1 else kw(node, "url"), croot, node)
            else:
                self.http(last.upper(), a0 if a0 is not None else kw(node, "url"), croot, node)
            return
        if origin and origin.startswith("http:") and last in HTTP_LIB_METHODS:
            if last in ("request", "stream"):
                self.http((const_str(a0) or "").upper() or None, args[1] if len(args) > 1 else kw(node, "url"), origin[5:], node)
            else:
                self.http(last.upper(), a0 if a0 is not None else kw(node, "url"), origin[5:], node)
            return
        if canon.endswith("urlopen") or canon in ("urllib.request.Request",):
            self.http(const_str(kw(node, "method")), a0, "urllib", node)
            return

        # ---- AI providers
        if re.search(r"(^|\.)messages\.(create|stream|count_tokens|parse)$", callee) and (self.uses("anthropic") or origin == "anthropic"):
            self.ai("anthropic", "messages." + last, node)
            return
        if re.search(r"(^|\.)(chat\.completions|completions|embeddings|responses|images|moderations|ChatCompletion|Completion|Embedding)\.(create|parse|generate|stream)$", callee) and (self.uses("openai") or origin == "openai"):
            self.ai("openai", ".".join(parts[-3:]) if len(parts) >= 3 else callee, node)
            return
        if last in ("SentenceTransformer", "CrossEncoder"):
            self.ai("sentence-transformers", last + "(" + (self.strval(a0) or "") + ")", node)
            return
        if origin == "st-model" and last in ("encode", "predict", "rank", "encode_query", "encode_document"):
            self.ai("sentence-transformers", last, node)
            return
        if croot == "transformers" or (self.uses("transformers") and last in ("pipeline", "from_pretrained")):
            if last == "pipeline":
                self.ai("huggingface", "pipeline:" + (self.strval(a0) or self.strval(kw(node, "task")) or "?"), node)
                return
            if last == "from_pretrained":
                self.ai("huggingface", parts[-2] + ".from_pretrained", node)
                return
        if last in ("ChatOpenAI", "ChatAnthropic", "OpenAIEmbeddings", "ChatGoogleGenerativeAI", "HuggingFaceEmbeddings") and self.uses_prefix("langchain"):
            prov = "anthropic" if "Anthropic" in last else "openai" if "OpenAI" in last else "google" if "Google" in last else "huggingface"
            self.ai(prov, last + " (client)", node)
            return
        if last in ("invoke", "ainvoke", "stream", "astream", "batch", "abatch", "stream_events", "astream_events") and (self.uses_prefix("langchain") or self.uses_prefix("langgraph")):
            prov = "langgraph" if (recv in self.compiled_graphs or self.uses_prefix("langgraph") and re.search(r"graph|app|workflow|agent", recv or "", re.I)) else "langchain"
            self.ai(prov, last, node)
            return
        if self.uses("cohere") and last in ("chat", "embed", "rerank", "generate"):
            self.ai("cohere", last, node)
            return
        if (self.uses_prefix("google.generativeai") or self.uses_prefix("google.genai") or self.uses("vertexai")) and last in ("generate_content", "embed_content", "generate_content_async"):
            self.ai("google", last, node)
            return

        # ---- LangGraph graph construction
        g = self.graphs.get(recv)
        if g is not None:
            if last == "add_node":
                if len(args) >= 2:
                    g["nodes"].append({"name": self.strval(args[0]) or self.seg(args[0], 40), "fn": dotted(args[1]) or self.seg(args[1], 60), "line": node.lineno})
                elif a0 is not None:
                    g["nodes"].append({"name": dotted(a0) or self.seg(a0, 40), "fn": dotted(a0) or self.seg(a0, 60), "line": node.lineno})
            elif last == "add_edge" and len(args) >= 2:
                g["edges"].append([self.node_name(args[0]), self.node_name(args[1])])
            elif last == "add_conditional_edges" and len(args) >= 2:
                targets = []
                m = args[2] if len(args) > 2 else kw(node, "path_map")
                if isinstance(m, ast.Dict):
                    targets = [self.node_name(v) for v in m.values]
                elif isinstance(m, (ast.List, ast.Tuple)):
                    targets = [self.node_name(v) for v in m.elts]
                g["conditional"].append({"from": self.node_name(args[0]), "router": dotted(args[1]) or self.seg(args[1], 60), "targets": targets, "line": node.lineno})
            elif last == "set_entry_point" and a0 is not None:
                g["edges"].append(["START", self.node_name(a0)])
            elif last == "set_finish_point" and a0 is not None:
                g["edges"].append([self.node_name(a0), "END"])
            elif last == "set_conditional_entry_point" and a0 is not None:
                g["conditional"].append({"from": "START", "router": dotted(a0) or self.seg(a0, 60), "targets": [], "line": node.lineno})
            return

        # ---- Airflow operators / dependencies
        if self.uses("airflow"):
            if (last.endswith("Operator") or last.endswith("Sensor")) and kw(node, "task_id") is not None:
                tid = self.strval(kw(node, "task_id")) or self.seg(kw(node, "task_id"), 40)
                dag = self.dag_for(node)
                pc = kw(node, "python_callable")
                if dag is not None:
                    dag["tasks"].append({"taskId": tid, "callable": dotted(pc) if pc is not None else None, "line": node.lineno, "operator": last})
                return
            if last == "chain" or canon.endswith("chain"):
                ids = [self.task_ids(a) for a in args]
                dag = self.dag_stack[-1] if self.dag_stack else (self.dags[-1] if self.dags else None)
                for i in range(len(ids) - 1):
                    for x in ids[i]:
                        for y in ids[i + 1]:
                            if dag is not None:
                                dag["deps"].append([x, y])
                return
            if last in ("set_downstream", "set_upstream") and a0 is not None:
                left = self.task_ids(node.func.value) if isinstance(node.func, ast.Attribute) else []
                right = self.task_ids(a0)
                dag = self.dags[-1] if self.dags else None
                for x in left:
                    for y in right:
                        if dag is not None:
                            dag["deps"].append([x, y] if last == "set_downstream" else [y, x])
                return
            if callee in self.taskflow:
                dag = self.dag_stack[-1] if self.dag_stack else None
                me = self.taskflow[callee]
                for a in list(args) + [k.value for k in node.keywords]:
                    for up in self.task_ids(a):
                        if dag is not None and [up, me] not in dag["deps"]:
                            dag["deps"].append([up, me])

        # ---- jobs / schedulers
        if last == "do" and isinstance(node.func, ast.Attribute) and (root_name(node.func) == "schedule" or self.module_of(root_name(node.func) or "") == "schedule"):
            sched = self.seg(node.func.value, 80)
            sched = re.sub(r"^schedule\.", "", sched)
            h = dotted(a0) if a0 is not None else None
            self.out["jobs"].append({"name": h or "scheduled job", "schedule": sched, "framework": "schedule", "handler": h, "line": node.lineno, "handlerIsRef": True})
            return
        if last == "add_job" and (origin == "scheduler" or self.uses("apscheduler")):
            h = dotted(a0) if a0 is not None else dotted(kw(node, "func"))
            trig = self.strval(args[1]) if len(args) > 1 else self.strval(kw(node, "trigger"))
            extras = [k.arg + "=" + self.seg(k.value, 30) for k in node.keywords if k.arg not in ("id", "name", "args", "kwargs", "replace_existing", "func", "trigger", "misfire_grace_time", "max_instances", "coalesce")]
            sched = collapse(((trig or "") + " " + ", ".join(extras)).strip(), 100) or None
            name = self.strval(kw(node, "id")) or self.strval(kw(node, "name")) or h or "scheduled job"
            self.out["jobs"].append({"name": name, "schedule": sched, "framework": "apscheduler", "handler": h, "line": node.lineno, "handlerIsRef": True})
            return
        if last == "add_task" and (self.uses("fastapi", "starlette") or "background" in recv.lower()):
            h = dotted(a0) if a0 is not None else None
            self.out["jobs"].append({"name": h or "background task", "schedule": None, "framework": "fastapi-background", "handler": h, "line": node.lineno, "handlerIsRef": True})
            return
        if last in ("delay", "apply_async") and recv and "(" not in recv and "[" not in recv:
            # Celery-specific call names; the task may be defined in another module
            self.msg("publish", recv.split(".")[-1], "celery", node)
            return
        if last == "send_task" and (recv in self.celery_apps or self.uses("celery")):
            self.msg("publish", self.strval(a0), "celery", node)
            return

        # ---- CLI
        if last == "ArgumentParser" and not self.argparse_seen:
            self.argparse_seen = True
            prog = self.strval(kw(node, "prog"))
            stem = re.sub(r"\.pyw?$", "", self.path.split("/")[-1])
            self.out["cli"].append({"name": prog or stem, "framework": "argparse", "handler": scope, "line": node.lineno})
            return
        if last == "add_parser" and recv in self.subparsers:
            return  # recorded via assignment (or below when not assigned)
        if last == "set_defaults" and recv in self.subcommands:
            f = kw(node, "func") or kw(node, "handler") or kw(node, "command")
            if f is not None and dotted(f):
                self.subcommands[recv]["handler"] = dotted(f)
                self.subcommands[recv]["handlerIsRef"] = True
            return
        if canon in ("fire.Fire",) and a0 is not None:
            stem = re.sub(r"\.pyw?$", "", self.path.split("/")[-1])
            self.out["cli"].append({"name": stem, "framework": "fire", "handler": dotted(a0), "line": node.lineno, "handlerIsRef": True})
            return

        # ---- routes registered by call
        if last in ("include_router", "register_blueprint", "mount") and args:
            if last == "mount":
                prefix = self.strval(a0) or ""
                target = args[1] if len(args) > 1 else kw(node, "app")
            else:
                target = a0
                pk = kw(node, "prefix") if last == "include_router" else kw(node, "url_prefix")
                prefix = self.strval(pk) or ""
            if target is not None and dotted(target):
                self.out["mounts"].append({"parentVar": recv.split(".")[0], "parentScope": "" if recv.split(".")[0] in self.module_vars or not self.in_function() else (scope or ""),
                                           "prefix": prefix, "targetExpr": dotted(target), "targetModule": None,
                                           "override": last == "register_blueprint" and kw(node, "url_prefix") is not None,
                                           "line": node.lineno, "framework": "flask" if last == "register_blueprint" else "fastapi"})
            return
        if last == "add_api_route" and len(args) >= 2:
            methods = self.methods_kw(node) or ["GET"]
            for m in methods:
                self.add_route_call(node, m, self.strval(a0), args[1], recv, "fastapi")
            return
        if last == "add_url_rule" and args:
            view = kw(node, "view_func") or (args[2] if len(args) > 2 else None)
            if view is not None:
                for m in self.methods_kw(node) or ["GET"]:
                    self.add_route_call(node, m, self.strval(a0), view, recv, "flask")
            return
        if re.match(r"^add_(get|post|put|patch|delete|route)$", last) and self.uses("aiohttp"):
            if last == "add_route" and len(args) >= 3:
                self.add_route_call(node, (const_str(a0) or "ALL").upper(), self.strval(args[1]), args[2], recv.split(".")[0], "aiohttp")
            elif len(args) >= 2:
                self.add_route_call(node, last[4:].upper(), self.strval(a0), args[1], recv.split(".")[0], "aiohttp")
            return
        if callee in ("path", "re_path", "url") and a0 is not None and (self.path.endswith("urls.py") or self.uses("django")):
            route = self.strval(a0)
            if route is None:
                return
            if callee == "re_path" or callee == "url":
                route = re.sub(r"^\^|\$$", "", route)
            view = args[1] if len(args) > 1 else kw(node, "view")
            if isinstance(view, ast.Call) and (dotted(view.func) or "").split(".")[-1] == "include":
                inc = view.args[0] if view.args else None
                mod = self.strval(inc)
                if isinstance(inc, ast.Tuple) and inc.elts:
                    mod = self.strval(inc.elts[0])
                self.out["mounts"].append({"parentVar": "__urls__", "parentScope": "", "prefix": route, "targetExpr": None if mod else (dotted(inc).replace(".urls", "") if inc is not None and dotted(inc) else None),
                                           "targetModule": mod, "override": False, "line": node.lineno, "framework": "django"})
            elif view is not None:
                self.add_route_call(node, "ALL", route, view, "__urls__", "django")
            return
        if last == "register" and self.uses("rest_framework") and len(args) >= 2:
            prefix = self.strval(a0)
            if prefix is not None:
                self.add_route_call(node, "ALL", prefix, args[1], recv.split(".")[0], "django")
            return

        # ---- messaging
        if (origin == "kafka-producer" or (re.search(r"producer", recv, re.I) and self.uses("kafka", "confluent_kafka", "aiokafka"))) and last in ("send", "produce", "send_and_wait"):
            t = a0 if a0 is not None else kw(node, "topic")
            s = self.strval(t)
            self.msg("publish", s, "kafka", node, ident=dotted(t) if s is None and t is not None else None)
            return
        if (origin == "kafka-consumer" or (re.search(r"consumer", recv, re.I) and self.uses("kafka", "confluent_kafka", "aiokafka"))) and last == "subscribe":
            t = a0 if a0 is not None else kw(node, "topics")
            if isinstance(t, (ast.List, ast.Tuple)):
                for e in t.elts:
                    s = self.strval(e)
                    self.msg("consume", s, "kafka", node, ident=dotted(e) if s is None else None)
            elif t is not None:
                s = self.strval(t)
                self.msg("consume", s, "kafka", node, ident=dotted(t) if s is None else None)
            return
        if last in ("KafkaConsumer", "AIOKafkaConsumer"):
            for a in args:
                s = self.strval(a)
                self.msg("consume", s, "kafka", node, ident=dotted(a) if s is None and isinstance(a, ast.Name) else None)
            return
        if last == "basic_publish" and self.uses("pika", "aio_pika"):
            rk = self.strval(kw(node, "routing_key"))
            ex = self.strval(kw(node, "exchange"))
            self.msg("publish", (ex + "/" + rk) if ex and rk else (rk or ex), "rabbitmq", node)
            return
        if last == "basic_consume" and self.uses("pika", "aio_pika"):
            q = self.strval(kw(node, "queue")) or self.strval(a0)
            cb = kw(node, "on_message_callback") or (args[1] if len(args) > 1 else None)
            self.msg("consume", q, "rabbitmq", node, handler=dotted(cb) if cb is not None else None)
            return
        if origin in ("redis", "redis-pubsub") or (self.uses("redis") and re.match(r"^(r|redis|redis_client|rds|cache|client|pubsub|ps|self\.redis|self\.r|self\.cache)$", recv)):
            low = last.lower()
            key = self.strval(a0.elts[0]) if isinstance(a0, (ast.List, ast.Tuple)) and a0.elts else self.strval(a0)
            if low == "publish":
                self.msg("publish", key, "redis", node, ident=dotted(a0) if key is None and a0 is not None else None)
            elif low in ("subscribe", "psubscribe"):
                for a in args:
                    self.msg("consume", self.strval(a), "redis", node)
            elif low in REDIS_PUSH:
                self.data("write", key, last, "redis", node, redis_op="push")
            elif low in REDIS_POP:
                self.data("read", key, last, "redis", node, redis_op="pop")
            elif low in REDIS_READ:
                self.data("read", key, last, "redis", node)
            elif low in REDIS_WRITE:
                self.data("write", key, last, "redis", node)
            if low in REDIS_READ or low in REDIS_WRITE or low in REDIS_PUSH or low in REDIS_POP or low in ("publish", "subscribe", "psubscribe"):
                return
        if self.uses_prefix("google.cloud.pubsub") or self.uses_prefix("google.cloud"):
            if last == "publish" and re.search(r"publisher", recv, re.I):
                self.msg("publish", self.strval(a0), "pubsub", node)
                return
            if last == "subscribe" and re.search(r"subscriber", recv, re.I):
                cb = kw(node, "callback")
                self.msg("consume", self.strval(a0), "pubsub", node, handler=dotted(cb) if cb is not None else None)
                return
        if self.uses("boto3", "aioboto3") and last in ("send_message", "send_message_batch", "receive_message"):
            q = self.strval(kw(node, "QueueUrl"))
            self.msg("publish" if last.startswith("send") else "consume", q, "sqs", node)
            return

        # ---- data access
        if last in ("execute", "executemany", "executescript", "exec_driver_sql", "fetch", "fetchrow", "fetchval") and a0 is not None:
            sql_node = a0
            if isinstance(a0, ast.Call) and (dotted(a0.func) or "").split(".")[-1] == "text" and a0.args:
                sql_node = a0.args[0]
            s = self.strval(sql_node)
            via = self.sql_via(origin)
            if s is not None and SQL_RE.match(s):
                self.data("sql", None, None, via, node, sql=s)
                return
            if isinstance(a0, ast.Call):
                inner = (dotted(a0.func) or "").split(".")[-1]
                if inner in ("select", "insert", "update", "delete"):
                    tgt = dotted(a0.args[0]) if a0.args else None
                    self.data("read" if inner == "select" else "write", tgt, inner + "(" + (tgt or "") + ")", "sqlalchemy", node)
                    return
            if (origin and origin.startswith("sql")) or origin == "sqlalchemy-session" or re.search(r"(cursor|cur|conn|connection|db|session|engine)$", recv or "", re.I):
                self.data("unknown", None, self.seg(a0, 80), via, node)
                return
        if (croot == "pandas" or croot == "polars") and PANDAS_READ.match(last):
            if last.startswith("read_sql"):
                s = self.strval(a0)
                self.data("sql" if s and SQL_RE.match(s) else "read", None if s and SQL_RE.match(s) else s, None if s and SQL_RE.match(s) else last, "pandas", node, sql=s if s and SQL_RE.match(s) else None)
            else:
                tgt = self.strval(a0) or self.strval(kw(node, "path")) or self.strval(kw(node, "filepath_or_buffer"))
                self.data("read", tgt, croot + "." + last, "pandas", node)
            return
        if PANDAS_WRITE.match(last) and self.uses("pandas", "polars") and recv:
            if last == "to_sql":
                self.data("write", self.strval(a0) or self.strval(kw(node, "name")), "to_sql", "pandas", node)
            else:
                self.data("write", self.strval(a0) or self.strval(kw(node, "path")), last, "pandas", node)
            return
        if callee in ("open", "io.open") and a0 is not None and "open" not in self.from_names:
            mode = self.strval(args[1]) if len(args) > 1 else self.strval(kw(node, "mode"))
            write = bool(mode) and any(c in mode for c in "wax+")
            self.data("write" if write else "read", self.strval(a0), "open(" + (mode or "r") + ")", "open", node)
            return
        if last in ("read_text", "read_bytes", "write_text", "write_bytes") and recv:
            tgt = self.strval(node.func.value) if isinstance(node.func, ast.Attribute) else None
            self.data("write" if last.startswith("write") else "read", tgt, "Path." + last, "open", node)
            return
        if croot == "numpy" and last in ("save", "savez", "savez_compressed", "savetxt", "load", "loadtxt", "genfromtxt", "fromfile"):
            self.data("read" if last.startswith("load") or last in ("genfromtxt", "fromfile") else "write", self.strval(a0) if last.startswith("load") or last in ("genfromtxt", "fromfile") else self.strval(a0), "numpy." + last, "numpy", node)
            return
        if croot in ("joblib", "torch", "pickle") and last in ("dump", "load", "save"):
            if croot == "pickle":
                return
            is_write = last in ("dump", "save")
            tgt = self.strval(args[1]) if is_write and len(args) > 1 else self.strval(a0) if not is_write else None
            self.data("write" if is_write else "read", tgt, croot + "." + last, "fs", node)
            return
        if croot == "faiss" and last in ("write_index", "read_index"):
            self.data("write" if last == "write_index" else "read", self.strval(args[1]) if last == "write_index" and len(args) > 1 else self.strval(a0), "faiss." + last, "faiss", node)
            return
        if origin == "faiss-index" and last in ("add", "add_with_ids", "search", "train", "remove_ids"):
            self.data("read" if last == "search" else "write", recv, "faiss." + last, "faiss", node)
            return
        if origin == "chroma-collection" and last in ("add", "upsert", "update", "delete", "query", "get"):
            self.data("read" if last in ("query", "get") else "write", self.origin_detail.get(recv) or recv, "chroma." + last, "chromadb", node)
            return
        if len(parts) >= 3 and parts[-2] == "objects" and (last in DJANGO_READ or last in DJANGO_WRITE):
            self.data("write" if last in DJANGO_WRITE else "read", parts[-3], parts[-3] + ".objects." + last, "django-orm", node)
            return
        if self.uses("sqlalchemy", "sqlmodel", "flask_sqlalchemy") and (origin == "sqlalchemy-session" or re.search(r"(^|\.)(session|db\.session|Session|db|sess)$", recv or "")):
            if last in ("add", "add_all", "delete", "merge", "commit", "flush", "bulk_save_objects", "bulk_insert_mappings"):
                tgt = None
                if a0 is not None and isinstance(a0, ast.Call):
                    tgt = dotted(a0.func)
                self.data("write", tgt, "session." + last, "sqlalchemy", node)
                return
            if last in ("query", "get", "scalars", "scalar", "exec", "get_one"):
                tgt = dotted(a0) if a0 is not None and isinstance(a0, (ast.Name, ast.Attribute)) else None
                if a0 is not None and isinstance(a0, ast.Call) and (dotted(a0.func) or "").split(".")[-1] == "select" and a0.args:
                    tgt = dotted(a0.args[0])
                self.data("read", tgt, "session." + last, "sqlalchemy", node)
                return
        if self.uses("pymongo", "motor") and last in MONGO_OPS:
            tgt = parts[-2] if len(parts) >= 3 else None
            if isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Subscript):
                tgt = self.strval(node.func.value.slice if not hasattr(ast, "Index") or not isinstance(node.func.value.slice, getattr(ast, "Index")) else node.func.value.slice.value)
            write = re.match(r"^(insert|update|delete|replace|bulk|find_one_and)", last) is not None
            self.data("write" if write else "read", tgt, (tgt or recv) + "." + last, "pymongo", node)
            return

    def uses_prefix(self, prefix):
        return any(m == prefix or m.startswith(prefix + ".") or m.startswith(prefix + "_") for m in self.imported)

    def sql_via(self, origin):
        if origin and origin.startswith("sql:"):
            return origin[4:]
        if origin == "sqlalchemy-session":
            return "sqlalchemy"
        for m, via in (("sqlite3", "sqlite3"), ("psycopg2", "psycopg2"), ("psycopg", "psycopg"), ("pymysql", "mysql"), ("mysql", "mysql"),
                       ("sqlalchemy", "sqlalchemy"), ("sqlmodel", "sqlalchemy"), ("duckdb", "duckdb"), ("asyncpg", "postgres"), ("aiosqlite", "sqlite3")):
            if self.uses(m):
                return via
        return "sql"

    def methods_kw(self, node):
        m = kw(node, "methods")
        if isinstance(m, (ast.List, ast.Tuple, ast.Set)):
            return [const_str(e).upper() for e in m.elts if const_str(e)]
        return None

    def add_route_call(self, node, method, path, view, router_var, framework):
        if path is None:
            return
        if framework == "django" and not path.startswith("/"):
            pass
        hd = dotted(view) or self.seg(view, 60)
        hd = re.sub(r"\.as_view\(\.\.\.\)$", "", hd)
        rinfo = self.routers.get(router_var) or {}
        self.out["routes"].append({
            "method": method, "rawPath": path, "ownPrefix": rinfo.get("prefix") or "", "overridable": bool(rinfo.get("overridable")),
            "handler": hd, "handlerIsSymbol": False, "line": node.lineno, "framework": framework,
            "routerVar": router_var, "routerScope": "" if (router_var in self.module_vars or router_var == "__urls__" or not self.in_function()) else (self.sym_scope() or ""),
            "middleware": [], "handlerText": self.seg(view, 80),
        })

    def node_name(self, n):
        s = const_str(n)
        if s is not None:
            return s
        d = dotted(n) or self.seg(n, 40)
        if d in ("START", "END") or d.endswith(".START") or d.endswith(".END"):
            return d.split(".")[-1]
        return d

    def dag_for(self, call):
        d = kw(call, "dag")
        if d is not None and isinstance(d, ast.Name) and d.id in self.origin_detail and self.origins.get(d.id) == "dag":
            return self.dags[self.origin_detail[d.id]]
        if self.dag_stack:
            return self.dag_stack[-1]
        return self.dags[-1] if self.dags else None

    def task_ids(self, node):
        if isinstance(node, ast.Name):
            if node.id in self.task_vars:
                return [self.task_vars[node.id]]
            return []
        if isinstance(node, (ast.List, ast.Tuple)):
            out = []
            for e in node.elts:
                out.extend(self.task_ids(e))
            return out
        if isinstance(node, ast.Call):
            d = dotted(node.func) or ""
            if d in self.taskflow:
                return [self.taskflow[d]]
            tid = kw(node, "task_id")
            if tid is not None:
                return [self.strval(tid) or self.seg(tid, 40)]
            # TaskFlow `.override(task_id=...)()` or `.expand(...)`
            if isinstance(node.func, ast.Attribute):
                return self.task_ids(node.func.value)
        if isinstance(node, ast.BinOp):
            return self.airflow_chain(node)
        return []

    def airflow_chain(self, node):
        """record deps for a >> b >> [c, d]; returns the task ids at the right-hand end"""
        if not isinstance(node, ast.BinOp) or not isinstance(node.op, (ast.RShift, ast.LShift)):
            return self.task_ids(node)
        left = self.airflow_chain(node.left)
        right = self.task_ids(node.right)
        dag = self.dag_stack[-1] if self.dag_stack else (self.dags[-1] if self.dags else None)
        if dag is not None:
            for x in left:
                for y in right:
                    pair = [x, y] if isinstance(node.op, ast.RShift) else [y, x]
                    if pair not in dag["deps"]:
                        dag["deps"].append(pair)
        return right


def extract(path, content):
    ex = Extractor(path, content)
    try:
        return ex.run()
    except SyntaxError as e:
        return {"path": path, "ok": False, "error": "SyntaxError at line %s: %s" % (e.lineno, collapse(e.msg or "", 120))}
    except RecursionError:
        return {"path": path, "ok": False, "error": "file too deeply nested for the AST walker"}
    except (ValueError, MemoryError) as e:
        return {"path": path, "ok": False, "error": "%s: %s" % (e.__class__.__name__, collapse(str(e), 120))}


def main():
    sys.setrecursionlimit(10000)
    raw = sys.stdin.buffer.read().decode("utf-8", "replace")
    items = json.loads(raw)
    results = []
    for item in items:
        try:
            results.append(extract(item.get("path", ""), item.get("content", "")))
        except Exception as e:  # never let one file break the batch
            results.append({"path": item.get("path", ""), "ok": False, "error": "extractor error: %s: %s" % (e.__class__.__name__, collapse(str(e), 120))})
    sys.stdout.buffer.write(json.dumps(results, ensure_ascii=False).encode("utf-8"))
    sys.stdout.flush()


if __name__ == "__main__":
    main()

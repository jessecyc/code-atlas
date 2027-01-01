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
import builtins
import json
import re
import sys
from http import HTTPStatus

MAX_TEXT = 120
SQL_RE = re.compile(r"^\s*(?:--[^\n]*\n\s*)*(SELECT|INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER|WITH|PRAGMA|TRUNCATE|MERGE|UPSERT|BEGIN|COMMIT|GRANT|REVOKE)\b", re.I)
ROUTE_ATTRS = {"get", "post", "put", "patch", "delete", "head", "options", "route", "api_route", "websocket"}
HTTP_LIB_METHODS = {"get", "post", "put", "patch", "delete", "head", "options", "request", "stream"}
REDIS_READ = {"get", "mget", "hget", "hgetall", "hmget", "exists", "keys", "scan", "lrange", "llen", "smembers", "sismember", "scard", "zrange", "zrangebyscore", "zscore", "zcard", "ttl", "hexists", "hkeys", "hvals", "xread", "xrange"}
REDIS_WRITE = {"set", "setex", "setnx", "mset", "delete", "unlink", "hset", "hmset", "hdel", "hincrby", "incr", "incrby", "decr", "decrby", "expire", "sadd", "srem", "zadd", "zrem", "zincrby", "xadd", "append", "getdel", "flushall", "flushdb", "rpoplpush", "ltrim", "lrem", "lset"}
REDIS_PUSH = {"lpush", "rpush"}
REDIS_POP = {"blpop", "brpop", "lpop", "rpop", "brpoplpush", "blmove"}
MONGO_OPS = {"insert_one", "insert_many", "find", "find_one", "update_one", "update_many", "delete_one", "delete_many", "replace_one", "aggregate", "count_documents", "bulk_write", "find_one_and_update", "find_one_and_delete", "find_one_and_replace", "distinct"}
DJANGO_READ = {"filter", "get", "all", "exclude", "count", "first", "last", "exists", "values", "values_list", "order_by", "annotate", "aggregate", "select_related", "prefetch_related", "in_bulk", "iterator", "latest", "earliest", "raw"}
DJANGO_WRITE = {"create", "update", "delete", "get_or_create", "update_or_create", "bulk_create", "bulk_update"}
# a query that goes on after one of these still gives rows of the same table
QUERY_STEPS = {"filter", "filter_by", "where", "order_by", "limit", "offset", "options", "distinct", "execution_options", "with_for_update", "all", "first", "one", "one_or_none", "first_or_404", "one_or_404", "get", "get_or_404", "scalar", "scalars", "scalar_one", "scalar_one_or_none", "unique", "paginate", "exclude", "select_related", "prefetch_related", "last", "latest", "earliest", "iterator"}
# calls that take the class of the rows they give, or a query for them
TAKES_CLASS = {"select", "query", "get", "get_one", "get_or_404", "first_or_404", "one_or_404", "get_object_or_404", "get_list_or_404", "select_from", "insert", "update", "delete", "scalar", "scalars", "execute", "exec", "paginate", "merge"}
MODEL_QUERY = QUERY_STEPS | {"count", "join", "outerjoin", "group_by", "having", "with_entities", "exists", "delete", "update", "from_statement"}
CLASS_NAME = re.compile(r"^_?[A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9]*$")
PANDAS_READ = re.compile(r"^read_(csv|parquet|json|excel|sql|sql_query|sql_table|feather|pickle|table|html|xml|orc|hdf|fwf|ndjson|ipc|avro|delta)$")
PANDAS_WRITE = re.compile(r"^(to|write)_(csv|parquet|json|excel|sql|feather|pickle|hdf|orc|xml|ndjson|ipc|avro|delta|database)$")
FILE_MODE = re.compile(r"^(?=.*[rwax])[rwaxbt+]{1,3}$")
STATUS_NAME = re.compile(r"HTTP_(\d{3})_")
HTTP_CLIENTS = ("requests", "httpx", "httpx2")
STDLIB = getattr(sys, "stdlib_module_names", frozenset())
BUILTIN_NAMES = frozenset(dir(builtins))
# subprocess functions and friends: name -> the command is one line for a shell
PROGRAM_STARTS = {
    "subprocess.run": False, "subprocess.Popen": False, "subprocess.call": False, "subprocess.check_call": False, "subprocess.check_output": False,
    "subprocess.getoutput": True, "subprocess.getstatusoutput": True, "os.system": True, "os.popen": True, "os.startfile": False,
    "asyncio.create_subprocess_exec": False, "asyncio.create_subprocess_shell": True, "pty.spawn": False,
}
ERROR_RESPONSE = re.compile(r"(^|\.)(HTTPException|HTTPError|HttpError|APIError|ApiError|APIException)$")
RESPONSE_CLASS = re.compile(r"(^|\.)((JSON|ORJSON|UJSON|PlainText|HTML|File|Streaming|Redirect|Http|Json|EventSource)?Response|jsonify|send_file|make_response)$")
# widgets of page libraries that a person presses; other fields only count with a handler of their own
PAGE_BUTTONS = {"button", "form_submit_button", "download_button", "link_button", "chat_input"}
PAGE_FIELDS = {"checkbox", "toggle", "radio", "selectbox", "multiselect", "slider", "select_slider", "text_input", "text_area", "number_input", "date_input", "time_input", "file_uploader", "color_picker", "camera_input", "data_editor"}
TK_WIDGETS = {"Button": "button", "Checkbutton": "input", "Radiobutton": "input", "Scale": "input", "CTkButton": "button", "CTkCheckBox": "input", "CTkSwitch": "input"}
# calls that register something once per row when they stand in a loop over a literal list
REGISTRATIONS = {"add_parser", "add_node", "add_edge", "add_conditional_edges", "add_url_rule", "add_api_route", "add_route"}
MAX_ROWS = 60
NONE = {"k": "none"}
UNKNOWN = {"k": "unknown"}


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


PATH_CALLS = ("read_text", "read_bytes", "write_text", "write_bytes", "unlink")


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


def text_val(text):
    return {"k": "text", "parts": [text]}


def own_statements(body):
    """statements of a function body, not those of functions and classes inside it"""
    for st in body:
        yield st
        if isinstance(st, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            continue
        for field in ("body", "orelse", "finalbody"):
            for inner in own_statements(getattr(st, field, None) or []):
                yield inner
        for h in getattr(st, "handlers", None) or []:
            for inner in own_statements(h.body):
                yield inner
        for c in getattr(st, "cases", None) or []:
            for inner in own_statements(c.body):
                yield inner


def assignments(body):
    """names set in a function: the value expression when a name is set once and directly, else None"""
    seen = {}
    for st in own_statements(body):
        if isinstance(st, ast.Assign):
            targets = st.targets
        elif isinstance(st, (ast.With, ast.AsyncWith)):
            targets = [i.optional_vars for i in st.items if i.optional_vars is not None]
        else:
            targets = [st.target] if isinstance(st, (ast.AugAssign, ast.AnnAssign, ast.For, ast.AsyncFor)) else []
        for t in targets:
            for n in ast.walk(t):
                if isinstance(n, ast.Name):
                    plain = isinstance(st, (ast.Assign, ast.AnnAssign)) and isinstance(t, ast.Name)
                    seen[n.id] = None if n.id in seen or not plain else st.value
    return seen


MAKES_REDIS = re.compile(r"^(redis\.(asyncio\.)?)?(Redis|StrictRedis)(\.from_url)?$|^redis\.(asyncio\.)?from_url$")


def redis_fields(tree):
    """`client = redis.Redis(...)` and then `Cache(client)`: the fields in which a class of the file keeps that client."""
    if not any(isinstance(n, (ast.Import, ast.ImportFrom)) and "redis" in [(getattr(n, "module", None) or "").split(".")[0]] + [a.name.split(".")[0] for a in n.names] for n in ast.walk(tree)):
        return {}
    classes = {n.name: n for n in tree.body if isinstance(n, ast.ClassDef)}
    out = {}
    for fn in [n for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))]:
        inside = list(ast.walk(fn))
        clients = {t.id for n in inside if isinstance(n, ast.Assign) and isinstance(n.value, ast.Call) and MAKES_REDIS.match(dotted(n.value.func) or "") for t in n.targets if isinstance(t, ast.Name)}
        for call in [n for n in inside if clients and isinstance(n, ast.Call) and dotted(n.func) in classes]:
            cls = classes[dotted(call.func)]
            init = next((s for s in cls.body if isinstance(s, ast.FunctionDef) and s.name == "__init__"), None)
            if init is None:
                continue
            params = [a.arg for a in init.args.args[1:]]
            given = {p for p, a in zip(params, call.args) if isinstance(a, ast.Name) and a.id in clients}
            given |= {k.arg for k in call.keywords if isinstance(k.value, ast.Name) and k.value.id in clients}
            for n in ast.walk(init):
                if isinstance(n, ast.Assign) and isinstance(n.value, ast.Name) and n.value.id in given:
                    out.setdefault(cls.name, set()).update(dotted(t) for t in n.targets if isinstance(t, ast.Attribute) and dotted(t))
    return out


class Scope(object):
    __slots__ = ("qname", "kind", "params", "ann", "sym", "cls", "inputs", "assigned")

    def __init__(self, qname, kind, params=None, ann=None, sym=None, cls=None, inputs=None, assigned=None):
        self.qname = qname
        self.kind = kind
        self.params = params or set()
        self.ann = ann or {}
        self.sym = sym
        self.cls = cls
        self.inputs = inputs or {}        # parameter -> (position without self, default expression)
        self.assigned = assigned or {}    # local name -> its only value, None when it has several


class Extractor(object):
    def __init__(self, path, src):
        self.path = path
        self.src = src
        self.lines = src.split("\n")
        self.out = {
            "path": path, "ok": True, "error": None, "moduleDoc": None, "isMain": False, "mainCalls": [],
            "allNames": None, "imports": [], "symbols": [], "moduleVars": [], "constants": {},
            "classBases": {}, "classFields": {}, "instances": [], "calls": [], "routes": [], "mounts": [],
            "http": [], "data": [], "cli": [], "jobs": [], "messaging": [], "env": [], "ui": [], "answers": [], "starts": [], "cliGroups": [],
            "values": {}, "results": {}, "returned": {}, "appMiddleware": [], "routerPrefixes": {}, "templates": [], "formModels": {},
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
        self.loop_values = {}      # loop variable -> expression of the row that is registered now
        self.page_names = set()    # names that stand for a Streamlit page or a part of it
        self.pressed = {}          # `go = st.button("Ask")`: name -> its control entry
        self.widgets = {}          # name -> control entry that still gets its handler (`btn.click(fn)`)
        self.parser_programs = {}  # ArgumentParser variable -> prog
        self.pressed_calls = {}    # id of a button call -> its control entry
        self.paired_status = {}    # id of a response call -> the status returned with it
        self.given_clients = {}    # class name -> fields that hold a Redis client the file makes and hands to it
        self.rows = {}             # (function, name) -> class of the database rows the name holds
        self.changed = {}          # function -> classes of the rows it changed and has not saved yet
        self.saved = set()         # functions that already said what they save
        self.after = {}            # id of a call -> the methods called on its result: x.filter(...).delete()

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
        if isinstance(node, ast.Name) and node.id in self.loop_values:
            node = self.loop_values[node.id]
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

    # ------------------------------------------------------------------ values
    def val(self, node, depth=0):
        """The expression in the small value form of values.ts: literals, names and gaps. Nothing is evaluated."""
        if node is None:
            return NONE
        if depth > 7:
            return UNKNOWN
        here = self.this_folder(node)
        if here is not None:
            return {"k": "here", "up": here}
        if isinstance(node, ast.Constant):
            return self.constant_val(node.value)
        if isinstance(node, (ast.Await, ast.NamedExpr)):
            return self.val(node.value, depth)
        if isinstance(node, ast.JoinedStr):
            return {"k": "text", "parts": [str(p.value) if isinstance(p, ast.Constant) else self.part(p.value, depth) for p in node.values]}
        if isinstance(node, ast.Name):
            return self.name_val(node.id, depth)
        if isinstance(node, ast.Attribute):
            return self.attribute_val(node, depth)
        if isinstance(node, ast.BoolOp):
            options = [self.val(v, depth + 1) for v in node.values]
            return {"k": "either", "options": options, "decided": "first"} if isinstance(node.op, ast.Or) else {"k": "either", "options": [options[-1], NONE], "decided": "running"}
        if isinstance(node, ast.IfExp):
            return {"k": "either", "options": [self.val(node.body, depth + 1), self.val(node.orelse, depth + 1)], "decided": "running"}
        if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Div)):
            return self.joined([node.left, node.right], "/" if isinstance(node.op, ast.Div) else "", depth)
        if isinstance(node, (ast.List, ast.Tuple)):
            return {"k": "list", "items": [UNKNOWN if isinstance(e, ast.Starred) else self.val(e, depth + 1) for e in node.elts[:MAX_ROWS]]}
        if isinstance(node, ast.Dict):
            props, rest = {}, []
            for k, v in list(zip(node.keys, node.values))[:MAX_ROWS]:
                if k is None:
                    rest.append(self.val(v, depth + 1))
                elif const_str(k) is not None:
                    props[const_str(k)] = self.val(v, depth + 1)
            return {"k": "object", "props": props, "rest": rest}
        if isinstance(node, ast.Call):
            return self.call_val(node, depth)
        return UNKNOWN

    def constant_val(self, v):
        if v is None:
            return NONE
        if isinstance(v, (str, bytes)):
            return text_val(v if isinstance(v, str) else v.decode("utf-8", "replace"))
        # no infinities and no numbers JSON cannot carry exactly
        return {"k": "number", "value": v} if type(v) in (int, float) and abs(v) < 1e15 else UNKNOWN

    def part(self, node, depth):
        v = self.val(node, depth + 1)
        return {"src": self.seg(node, 60), "val": v}

    def joined(self, nodes, separator, depth):
        """`a + b`, `folder / name`, os.path.join(a, b)"""
        parts = []
        for n in nodes:
            if parts and separator:
                parts.append(separator)
            v = self.val(n, depth + 1)
            if v["k"] == "number" and not separator:
                return UNKNOWN
            parts.extend(v["parts"] if v["k"] == "text" else [{"src": self.seg(n, 60), "val": v}])
        return {"k": "text", "parts": parts}

    def name_val(self, name, depth):
        if name in self.loop_values:
            return self.val(self.loop_values[name], depth + 1)
        for s in reversed(self.scopes):
            if s.kind != "function":
                continue
            if name in s.inputs:
                if s.sym is None or s.qname != self.sym_scope():
                    return UNKNOWN
                index, default = s.inputs[name]
                out = {"k": "param", "index": index, "name": name, "path": []}
                if default is not None:
                    out["fallback"] = self.val(default, depth + 1)
                return out
            if name in s.assigned:
                return self.val(s.assigned[name], depth + 1) if s.assigned[name] is not None else UNKNOWN
            if name in s.params:
                return UNKNOWN
        return {"k": "name", "path": [name]}

    def attribute_val(self, node, depth):
        d = self.canon(dotted(node) or "")
        if d == "sys.executable":
            return text_val("python")
        of = self.val(node.value, depth + 1)
        if of["k"] == "param":
            return {"k": "param", "index": of["index"], "name": of["name"], "path": of["path"] + [node.attr]}
        if of["k"] == "name":
            return {"k": "name", "path": of["path"] + [node.attr]}
        return UNKNOWN

    def call_val(self, node, depth):
        callee = dotted(node.func)
        canon = self.canon(callee or "")
        last = (callee or "").split(".")[-1]
        if isinstance(node.func, ast.Attribute):
            if last in ("resolve", "absolute", "as_posix", "strip", "upper", "lower", "encode", "expanduser", "as_uri") or last == "format":
                return self.val(node.func.value, depth + 1)
            if last == "joinpath":
                return self.joined([node.func.value] + node.args, "/", depth)
            if last == "with_name" and node.args and self.this_file(node.func.value):
                return {"k": "text", "parts": [{"src": "", "val": {"k": "here", "up": 0}}, "/"] + [self.part(node.args[0], depth)]}
        if canon in ("os.path.join", "pathlib.Path", "pathlib.PurePath") and node.args:
            return self.joined(node.args, "/", depth)
        if canon in ("os.path.abspath", "os.path.realpath", "json.dumps") and node.args:
            return self.val(node.args[0], depth + 1)
        if callee == "dict" and not node.args:
            return {"k": "object", "props": {k.arg: self.val(k.value, depth + 1) for k in node.keywords if k.arg}, "rest": [self.val(k.value, depth + 1) for k in node.keywords if not k.arg]}
        if callee is None or "(" in callee or "[" in callee:
            return UNKNOWN
        out = {"k": "call", "callee": callee, "args": [UNKNOWN if isinstance(a, ast.Starred) else self.val(a, depth + 1) for a in node.args[:6]]}
        if node.keywords:
            out["named"] = {k.arg: self.val(k.value, depth + 1) for k in node.keywords if k.arg}
        return out

    def field_val(self, value):
        """Value of a field; the parameters of the method that sets it are not known to the other methods."""
        scopes, self.scopes = self.scopes, [Scope("", "function", params=self.scope.params)]
        try:
            return self.val(value)
        finally:
            self.scopes = scopes

    def this_file(self, node):
        """`__file__`, `Path(__file__)`, also resolved"""
        if isinstance(node, ast.Name):
            return node.id == "__file__"
        if isinstance(node, ast.Call):
            d = dotted(node.func) or ""
            if d.split(".")[-1] in ("resolve", "absolute") and isinstance(node.func, ast.Attribute):
                return self.this_file(node.func.value)
            return d.split(".")[-1] in ("Path", "abspath", "realpath") and len(node.args) == 1 and self.this_file(node.args[0])
        return False

    def this_folder(self, node):
        """How many levels above the folder of this file: Path(__file__).parent -> 0, .parents[2] -> 2."""
        if isinstance(node, ast.Attribute) and node.attr == "parent":
            if self.this_file(node.value):
                return 0
            up = self.this_folder(node.value)
            return None if up is None else up + 1
        if isinstance(node, ast.Subscript) and isinstance(node.value, ast.Attribute) and node.value.attr == "parents" and self.this_file(node.value.value):
            i = node.slice.value if hasattr(ast, "Index") and isinstance(node.slice, getattr(ast, "Index")) else node.slice
            return i.value if isinstance(i, ast.Constant) and isinstance(i.value, int) else None
        if isinstance(node, ast.Call):
            d = dotted(node.func) or ""
            if d.split(".")[-1] == "dirname" and len(node.args) == 1:
                if self.this_file(node.args[0]):
                    return 0
                up = self.this_folder(node.args[0])
                return None if up is None else up + 1
            if d.split(".")[-1] in ("resolve", "absolute") and isinstance(node.func, ast.Attribute):
                return self.this_folder(node.func.value)
        return None

    def named_ref(self, node):
        """name an expression stands for, also when it is the variable of a loop over literal rows"""
        if isinstance(node, ast.Name) and node.id in self.loop_values:
            node = self.loop_values[node.id]
        return dotted(node)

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
        self.given_clients = redis_fields(tree)
        self.out["constants"] = dict(self.consts)
        self.out["allNames"] = self.all_names
        for name, value in assignments(tree.body).items():
            v = self.val(value) if value is not None else UNKNOWN
            if v["k"] != "unknown":
                self.out["values"][name] = v
        for st in tree.body:
            self.visit(st)
        self.out["moduleVars"] = sorted(self.module_vars)
        self.out["routerPrefixes"] = {n: [r["prefix"], r["overridable"]] for n, r in self.routers.items() if n in self.module_vars and (r["prefix"] or r["overridable"])}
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
        if isinstance(ann, ast.BinOp) and isinstance(ann.op, ast.BitOr):
            # Client | None
            types = [t for t in (self.type_name(ann.left), self.type_name(ann.right)) if t]
            return types[0] if len(types) == 1 else None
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
        given = self.given_clients.get(node.name, ())
        for field in given:
            self.origins[field] = "redis"
        for st in node.body:
            # class-level annotated fields: repo: TaskRepo
            if isinstance(st, ast.AnnAssign) and isinstance(st.target, ast.Name):
                t = self.type_name(st.annotation)
                if t:
                    self.out["classFields"].setdefault(qname, {})[st.target.id] = t
            self.visit(st)
        for field in given:
            self.origins.pop(field, None)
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
        self.scopes.append(Scope(qname, "function", params=names | self.closure_params(), ann=ann, sym=sym, cls=cls,
                                 inputs=self.positions(node.args, parent.kind == "class"), assigned=assignments(node.body)))
        for st in node.body:
            self.visit(st)
        self.returns_of(node, qname)
        self.scopes.pop()
        if pushed_dag:
            self.dag_stack.pop()

    def positions(self, args, in_class):
        """parameter -> (position as a caller counts it, default expression)"""
        pos = list(getattr(args, "posonlyargs", []) or []) + list(args.args)
        defaults = [None] * (len(pos) - len(args.defaults)) + list(args.defaults)
        skip = 1 if in_class and pos and pos[0].arg in ("self", "cls") else 0
        out = {a.arg: (i - skip, d) for i, (a, d) in enumerate(zip(pos, defaults)) if i >= skip}
        out.update({a.arg: (len(pos) + i, d) for i, (a, d) in enumerate(zip(args.kwonlyargs, args.kw_defaults))})
        return out

    def returns_of(self, node, qname):
        """What the function hands back: values that can be followed, and the names objects come from."""
        returned = [st.value for st in own_statements(node.body) if isinstance(st, ast.Return) and st.value is not None]
        names = [dotted(v.func if isinstance(v, ast.Call) else v) for v in (r.value if isinstance(r, ast.Await) else r for r in returned)]
        if any(names):
            self.out["returned"][qname] = [n for n in names if n]
        if 0 < len(returned) <= 3:
            options = [self.val(r) for r in returned]
            if any(o["k"] != "unknown" for o in options):
                self.out["results"][qname] = options[0] if len(options) == 1 else {"k": "either", "options": options, "decided": "running"}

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
        self.scopes.append(Scope(cur.qname, "function", params=names | self.closure_params(), ann={}, sym=None, cls=cur.cls, inputs=self.positions(node.args, False)))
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
                entry = {"name": name, "framework": fw, "handler": qname, "line": dec.lineno, "app": recv}
                if attr == "group":
                    self.out["cliGroups"].append([node.name, name])
                self.out["cli"].append(self.with_help(entry, kw(call, "help") if call is not None else None, node))
            # @app.middleware("http"), @app.before_request
            elif recv in self.routers and (attr == "before_request" or (attr == "middleware" and call is not None)):
                self.out["appMiddleware"].append([recv, node.name, dec.lineno])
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

    def with_help(self, entry, text, function=None):
        """Add the author's help text: help="..." or the first paragraph of the docstring."""
        literal = const_str(self.loop_values.get(text.id, text) if isinstance(text, ast.Name) else text)
        if literal:
            entry["help"], entry["helpLine"] = collapse(literal, 300), text.lineno
        elif function is not None and ast.get_docstring(function):
            entry["help"], entry["helpLine"] = first_para(ast.get_docstring(function)), function.body[0].lineno
        return entry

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
        self.plain_answer(node, qname, kw(dec, "status_code"), rinfo["framework"])
        sent = [n.args[0] for n in ast.walk(node) if isinstance(n, ast.Call) and n.args and (dotted(n.func) or "").split(".")[-1] in ("FileResponse", "send_file")]
        for m in methods:
            self.out["routes"].append({
                "method": m, "rawPath": raw, "ownPrefix": prefix, "overridable": bool(rinfo.get("overridable")),
                "handler": qname, "handlerIsSymbol": True, "line": dec.lineno, "framework": rinfo["framework"],
                "routerVar": recv.split(".")[0], "routerScope": rscope if recv.split(".")[0] not in self.module_vars else "",
                "middleware": mw, "handlerText": node.name, "sends": self.val(sent[0]) if len(sent) == 1 else None,
            })
        return True

    # assignments: origins, instances, fields, constants
    def v_Assign(self, node):
        if len(node.targets) == 1 and isinstance(node.targets[0], ast.Tuple) and isinstance(node.value, ast.Tuple) and len(node.targets[0].elts) == len(node.value.elts):
            # budget, client = Budget(cap), make_client()
            self.visit(node.value)
            for t, v in zip(node.targets[0].elts, node.value.elts):
                self.assign_target(t, v, node)
            return
        # t1 = PythonOperator(task_id='x') -> remember t1 -> 'x' (Airflow dependency arrows use variables)
        if isinstance(node.value, ast.Call):
            tid = kw(node.value, "task_id")
            if tid is not None:
                for t in node.targets:
                    if isinstance(t, ast.Name):
                        self.task_vars[t.id] = self.strval(tid) or self.seg(tid, 40)
        self.visit(node.value)
        about = (self.sym_scope() or "").split(".")
        if len(about) > 1 and about[-1] == "Meta" and any(isinstance(t, ast.Name) and t.id == "model" for t in node.targets) and dotted(node.value):
            self.out["formModels"][about[-2]] = dotted(node.value).split(".")[-1]
        page = self.strval(node.value) if any(isinstance(t, ast.Name) and t.id == "template_name" for t in node.targets) else None
        if page:
            self.out["templates"].append([page, node.lineno, self.sym_scope()])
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
        self.page_part(t, value)
        self.note_rows(t, value)
        if isinstance(t, (ast.Tuple, ast.List)):
            for e in t.elts:
                if isinstance(e, ast.Name) and self.scope.kind == "module" and not self.in_function():
                    self.module_vars.add(e.id)
            return
        if isinstance(t, ast.Attribute):
            d = dotted(t) or ""
            m = re.match(r"^(self|cls)\.(\w+)$", d)
            cls = self.enclosing_class()
            if id(value) in self.pressed_calls:
                self.widgets[d] = self.pressed_calls[id(value)]
            if m and cls:
                typ = None
                v = value.value if isinstance(value, ast.Await) else value
                if isinstance(v, ast.Call):
                    callee = dotted(v.func) or ""
                    # Repo(...), create_repo(...) (typed through its return annotation), redis.Redis(...), dict()
                    if callee and "(" not in callee and "[" not in callee:
                        typ = callee
                elif isinstance(value, ast.Name):
                    # client = Client() ... self.client = client, or a parameter with a type
                    made = [t for q, v, t in self.out["instances"] if v == value.id and q == self.sym_scope()]
                    typ = made[-1] if made else self.scope.ann.get(value.id)
                else:
                    typ = self.literal_type(value)
                if typ:
                    self.out["classFields"].setdefault(cls, {})[m.group(2)] = typ
                key = cls + "." + m.group(2)
                self.out["values"][key] = UNKNOWN if key in self.out["values"] else self.field_val(value)
                self.record_origin(d, value)
            if d.endswith("conf.beat_schedule") or d.endswith("beat_schedule"):
                self.celery_beat(value)
            return
        if not isinstance(t, ast.Name):
            return
        name = t.id
        pressed = self.pressed_calls.get(id(value))
        if pressed is not None:
            self.pressed[name] = self.widgets[name] = pressed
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
            self.parser_programs[name] = self.strval(kw(value, "prog"))
        elif last == "add_subparsers":
            self.subparsers[name] = self.parser_programs.get(recv)
        elif last == "add_parser" and recv in self.subparsers:
            self.subcommands[name] = self.subcommand_entry(value)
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
        elif last == "pipeline" and recv_origin == "redis":
            o = "redis"
        elif last == "pubsub" and recv_origin == "redis":
            o = "redis-pubsub"
        elif canon in ("requests.Session", "requests.session"):
            o = "http:requests"
        elif canon in ("httpx.Client", "httpx.AsyncClient", "httpx2.Client", "httpx2.AsyncClient"):
            o = "http:httpx"
            detail = self.strval(kw(value, "base_url"))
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
        elif last in ("BackgroundScheduler", "BlockingScheduler", "AsyncIOScheduler"):
            o = "scheduler"
        elif last in ("get_or_create_collection", "get_collection", "create_collection") and self.uses("chromadb"):
            o = "chroma-collection"
            detail = self.strval(value.args[0]) if value.args else self.strval(kw(value, "name"))
        elif self.uses("faiss") and last.startswith("Index"):
            o = "faiss-index"
        if o:
            self.origins[name] = o
            if detail is not None:
                self.origin_detail[name] = detail

    def subcommand_entry(self, call):
        """The command of `sub.add_parser("run", help="...")`, recorded once however it is written."""
        name = self.strval(call.args[0]) if call.args else self.strval(kw(call, "name"))
        if not name:
            return None
        known = self.cli_by_name.get(name)
        if known is not None and known["line"] == call.lineno:
            return known
        entry = {"name": name, "framework": "argparse", "handler": None, "line": call.lineno, "parent": self.subparsers.get(dotted(call.func.value) or "")}
        self.with_help(entry, kw(call, "help") or kw(call, "description"))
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
                    self.page_part(item.optional_vars, ce)
                    callee_last = callee.split(".")[-1]
                    if callee_last[:1].isupper() and "(" not in callee:
                        self.out["instances"].append([self.sym_scope() or "", item.optional_vars.id, callee])
        for st in node.body:
            self.visit(st)
        for _ in range(pushed):
            self.dag_stack.pop()

    v_AsyncWith = v_With

    # control flow
    def v_For(self, node):
        rows = self.literal_rows(node)
        registers = rows and any(isinstance(n, ast.Call) and (dotted(n.func) or "").split(".")[-1] in REGISTRATIONS for st in node.body for n in ast.walk(st))
        if not registers:
            self.note_rows(node.target, node.iter)
            self.generic(node)
            return
        # `for name, text in (("run", "..."), ...): sub.add_parser(name, help=text)` registers once per row
        self.visit(node.iter)
        outer = self.loop_values
        for i, row in enumerate(rows):
            self.loop_values = dict(outer, **row)
            kept = {k: len(v) for k, v in self.out.items() if i and isinstance(v, list) and k not in ("cli", "routes")}
            for st in node.body:
                self.visit(st)
            for k, n in kept.items():
                del self.out[k][n:]
        self.loop_values = outer

    v_AsyncFor = v_For

    def literal_rows(self, node):
        """Loop variables of a loop over a literal list, per row: [{name: expression}]."""
        if not isinstance(node.iter, (ast.Tuple, ast.List)) or len(node.iter.elts) > MAX_ROWS:
            return []
        rows = []
        for e in node.iter.elts:
            if isinstance(node.target, ast.Name):
                rows.append({node.target.id: e})
            elif isinstance(node.target, ast.Tuple) and isinstance(e, ast.Tuple) and len(e.elts) == len(node.target.elts) and all(isinstance(t, ast.Name) for t in node.target.elts):
                rows.append({t.id: v for t, v in zip(node.target.elts, e.elts)})
            else:
                return []
        return rows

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
        self.server_path(node)
        self.generic(node)
        self.pressed_test(node)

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
        if isinstance(st, (ast.With, ast.AsyncWith)):
            return self.exit_of(st.body)
        if isinstance(st, ast.Try):
            own = self.exit_of(st.orelse or st.body)
            return own if own and all(self.exit_of(h.body) for h in st.handlers) else None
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
        named = re.search(r"(^|\.)HTTPStatus\.([A-Z_]+)$", d)
        return int(getattr(HTTPStatus, named.group(2), 0)) or None if named else None

    def argparse_dispatch(self, node):
        if not self.cli_by_name or self.loop_values:
            return
        t = node.test
        if isinstance(t, ast.Compare) and len(t.comparators) == 1 and isinstance(t.ops[0], ast.Eq):
            name = const_str(t.comparators[0]) or const_str(t.left)
            if name in self.cli_by_name and self.cli_by_name[name]["handler"] is None:
                entry = self.cli_by_name[name]
                entry["bodyStart"], entry["bodyEnd"] = self.arm_range(node.body)
                # one call does the work; otherwise the lines of this branch are the command
                calls = [c for c in (self.statement_call(st) for st in node.body) if c and not re.match(r"(print|exit|info|debug|warning|error|log|[A-Z]\w*)$", c.split(".")[-1])]
                entry["handler"] = calls[0] if len(calls) == 1 else self.sym_scope()
                entry["handlerIsRef"] = len(calls) == 1

    def statement_call(self, st):
        v = getattr(st, "value", None)
        v = v.value if isinstance(v, ast.Await) else v
        d = dotted(v.func) if isinstance(v, ast.Call) else None
        return d if d and "(" not in d else None

    # ------------------------------------------------------------------ plain http.server
    def server_path(self, node):
        """`if self.path == "/data":` inside do_GET of a request handler is the address GET /data."""
        method = re.match(r"^do_(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$", (self.sym_scope() or "").split(".")[-1])
        if not method:
            return
        for n in ast.walk(node.test):
            if not isinstance(n, ast.Compare) or len(n.comparators) != 1 or not self.is_request_path(n.left):
                continue
            path = const_str(n.comparators[0])
            if path is None or not path.startswith("/"):
                continue
            if isinstance(n.ops[0], ast.Eq):
                start, end = self.arm_range(node.body)
            elif isinstance(n.ops[0], ast.NotEq) and self.exit_of(node.body):
                # every other address is refused first: the rest of the method answers this one
                start, end = self.end_of(node.body) + 1, self.scope_end()
            else:
                continue
            self.out["routes"].append({"method": method.group(1), "rawPath": path, "ownPrefix": "", "overridable": False, "handler": self.sym_scope(), "handlerIsSymbol": True, "line": n.lineno,
                                       "framework": "http", "routerVar": "__http__", "routerScope": "", "middleware": [], "handlerText": self.seg(node.test, 80), "bodyStart": start, "bodyEnd": max(start, end)})

    def is_request_path(self, node):
        if isinstance(node, ast.Name):
            for s in reversed(self.scopes):
                if s.kind == "function" and s.assigned.get(node.id) is not None:
                    return any(dotted(n) == "self.path" for n in ast.walk(s.assigned[node.id]))
            return False
        return any(dotted(n) == "self.path" for n in ast.walk(node))

    def scope_end(self):
        for s in reversed(self.scopes):
            if s.sym is not None:
                return s.sym["endLine"]
        return len(self.lines)

    # ------------------------------------------------------------------ answers to requests
    def answer(self, status, body, node, scope=None):
        self.out["answers"].append({"status": self.status_val(status), "body": self.val(body), "line": node.lineno, "scope": scope or self.sym_scope()})

    def plain_answer(self, fn, qname, status, framework):
        """FastAPI and Flask send what a handler returns with status 200, or the one named in the decorator."""
        data = (ast.Dict, ast.DictComp, ast.List, ast.ListComp, ast.Constant, ast.JoinedStr)
        returned = [st for st in own_statements(fn.body) if isinstance(st, ast.Return) and isinstance(st.value, data)]
        if framework not in ("fastapi", "flask") or not (returned or self.code_of(status)):
            return
        at = returned[-1] if returned else fn
        self.answer(status if status is not None else ast.Constant(value=200), None, at, scope=qname)

    def status_val(self, node):
        """a number, or the named constants status.HTTP_404_NOT_FOUND and HTTPStatus.NOT_FOUND"""
        code = self.code_of(node)
        return {"k": "number", "value": code} if code else self.val(node)

    def answers_of(self, node, callee, canon):
        last = callee.split(".")[-1]
        args = node.args
        number = {"k": "number", "value": 200}
        if last == "abort" and args and canon.split(".")[0] in ("flask", "quart", "bottle", "starlette", "werkzeug"):
            self.answer(args[0], args[1] if len(args) > 1 else kw(node, "description"), node)
        elif ERROR_RESPONSE.search(callee):
            status = kw(node, "status_code") or kw(node, "status") or next((a for a in args if self.code_of(a) or (isinstance(a, ast.Name) and re.search(r"status|code", a.id) and self.val(a)["k"] == "param")), None)
            if status is not None:
                rest = [a for a in args if a is not status]
                self.answer(status, kw(node, "detail") or kw(node, "message") or (rest[0] if rest else None), node)
        elif RESPONSE_CLASS.search(callee) and self.uses("fastapi", "starlette", "flask", "quart", "django", "aiohttp", "bottle", "sanic"):
            status = kw(node, "status_code") or kw(node, "status") or (args[1] if len(args) > 1 and last not in ("send_file", "FileResponse", "jsonify") else None)
            body = args[0] if args and last not in ("send_file", "FileResponse", "StreamingResponse", "EventSourceResponse", "RedirectResponse") else kw(node, "content")
            if last == "jsonify" and node.keywords and not args:
                body = ast.copy_location(ast.Dict(keys=[ast.copy_location(ast.Constant(value=k.arg), node) for k in node.keywords if k.arg], values=[k.value for k in node.keywords if k.arg]), node)
            paired = self.paired_status.get(id(node))
            entry = {"status": self.status_val(status if status is not None else paired) if status is not None or paired is not None else ({"k": "number", "value": 307} if last == "RedirectResponse" else number),
                     "body": self.val(body), "line": node.lineno, "scope": self.sym_scope()}
            self.out["answers"].append(entry)
        elif callee in ("self.send_response", "self.send_error") and args:
            self.answer(args[0], args[1] if len(args) > 1 and last == "send_error" else None, node)

    def v_Return(self, node):
        # Flask: return jsonify(error="..."), 404 / return {"error": "..."}, 404
        v = node.value
        if isinstance(v, ast.Tuple) and len(v.elts) >= 2 and self.code_of(v.elts[1]) and self.uses("flask", "quart", "bottle"):
            if isinstance(v.elts[0], ast.Call) and RESPONSE_CLASS.search(dotted(v.elts[0].func) or ""):
                self.paired_status[id(v.elts[0])] = v.elts[1]
            else:
                self.answer(v.elts[1], v.elts[0], node)
        self.generic(node)

    # ------------------------------------------------------------------ programs
    def program_start(self, node, canon):
        if canon not in PROGRAM_STARTS or not (node.args or kw(node, "args")):
            return
        shell_kw = kw(node, "shell")
        command = node.args[0] if node.args else kw(node, "args")
        rest = node.args[1:] if canon in ("asyncio.create_subprocess_exec",) else []
        self.out["starts"].append({
            "via": canon, "line": node.lineno, "scope": self.sym_scope(), "program": self.val(command),
            "args": {"k": "list", "items": [UNKNOWN if isinstance(a, ast.Starred) else self.val(a) for a in rest]} if rest else NONE,
            "shell": PROGRAM_STARTS[canon] or (isinstance(shell_kw, ast.Constant) and shell_kw.value is True),
        })

    # ------------------------------------------------------------------ pages written in Python
    def page_part(self, target, value):
        """Remember names that stand for a part of a Streamlit page: `left, right = st.columns(2)`."""
        if isinstance(value, ast.Subscript):
            value = value.value
        root = root_name(value) if value is not None else None
        if root is None or not (self.module_of(root) == "streamlit" or root in self.page_names):
            return
        if (dotted(value) or "").split(".")[-1].replace("(...)", "") in PAGE_BUTTONS | PAGE_FIELDS:
            return
        for n in ast.walk(target):
            if isinstance(n, ast.Name):
                self.page_names.add(n.id)

    def control(self, node, event, tag, label, label_from, handler=None):
        entry = {"event": event, "element": (dotted(node.func) or "").split(".")[-1], "control": tag, "label": collapse(label, 80) if label else None, "labelFrom": label_from if label else None,
                 "line": node.lineno, "scope": self.sym_scope(), "handler": dotted(handler) if handler is not None else None, "handlerText": self.seg(handler, 80) if handler is not None else "", "bodyStart": None, "bodyEnd": None}
        self.out["ui"].append(entry)
        return entry

    def controls_of(self, node, callee):
        root = root_name(node.func)
        parts = callee.split(".")
        last = parts[-1]
        text = self.strval(node.args[0]) if node.args else self.strval(kw(node, "label"))
        if len(parts) > 1 and (self.module_of(root or "") == "streamlit" or root in self.page_names) and "(" not in callee:
            handler = kw(node, "on_click") or kw(node, "on_change") or kw(node, "on_submit")
            if last in PAGE_BUTTONS:
                entry = self.control(node, "submit" if last in ("chat_input", "form_submit_button") else "click", "input" if last == "chat_input" else "a" if last == "link_button" else "button", text, "placeholder" if last == "chat_input" else "text", handler)
                self.pressed_calls[id(node)] = entry
            elif last in PAGE_FIELDS and handler is not None:
                self.control(node, "change", "input", text, "label", handler)
            return
        canon = self.canon(callee)
        module = canon.split(".")[0]
        if last in TK_WIDGETS and module in ("tkinter", "customtkinter", "ttkbootstrap"):
            self.control(node, "click", TK_WIDGETS[last], self.strval(kw(node, "text")), "text", kw(node, "command"))
        elif module == "nicegui" and last in ("button", "input", "checkbox", "switch", "select"):
            handler = kw(node, "on_click") or kw(node, "on_change")
            if handler is not None:
                self.control(node, "click" if last == "button" else "change", "button" if last == "button" else "input", text, "text" if last == "button" else "label", handler)
        elif (module == "gradio" and last == "Button") or (module in ("PyQt5", "PyQt6", "PySide2", "PySide6") and last in ("QPushButton", "QToolButton", "QAction")):
            self.pressed_calls[id(node)] = self.control(node, "click", "button", text or self.strval(kw(node, "value")), "text")
        elif last in ("click", "submit", "connect") and node.args and self.widgets.get(re.sub(r"\.(clicked|triggered)$", "", ".".join(parts[:-1]))) is not None:
            entry = self.widgets[re.sub(r"\.(clicked|triggered)$", "", ".".join(parts[:-1]))]
            entry["handler"], entry["handlerText"] = dotted(node.args[0]), self.seg(node.args[0], 80)

    def pressed_test(self, node):
        """`if st.button("Ask"):` and `go = st.button("Ask")` ... `if go:` run these lines when it is pressed."""
        t = node.test
        call = t.value if isinstance(t, ast.NamedExpr) else t
        entry = self.pressed_calls.get(id(call)) if isinstance(call, ast.Call) else self.pressed.get(t.id) if isinstance(t, ast.Name) else None
        if entry is not None and entry["handler"] is None and entry["bodyStart"] is None:
            entry["bodyStart"], entry["bodyEnd"] = self.arm_range(node.body)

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
        entry = [scope, callee_text, node.lineno, args_prev, id(node) in self.awaited, param_root, False, self.followed(node, root, param_root)]
        self.out["calls"].append(entry)
        inner = node.func.value if isinstance(node.func, ast.Attribute) else None
        if isinstance(inner, ast.Call):
            self.after[id(inner)] = (node.func.attr,) + self.after.get(id(node), ())
        # (folder / "a.json").read_text(): these names only belong to a path, whatever stands before the dot
        if callee is None and isinstance(node.func, ast.Attribute) and node.func.attr in PATH_CALLS:
            self.path_call(node, node.func.attr)
            entry[6] = True
        if callee:
            before = self.fact_count()
            try:
                self.classify(node, callee, scope)
                canon = self.canon(callee)
                self.answers_of(node, callee, canon)
                self.program_start(node, canon)
                self.controls_of(node, callee)
                # calls recognised as an effect (data access, HTTP, messaging, AI, route, job, CLI) are not "unresolved code"
                entry[6] = self.fact_count() != before
            except Exception as exc:  # classification must never break extraction
                self.out["dynamic"].append([node.lineno, "extractor could not classify call %s: %s" % (collapse(callee, 40), collapse(str(exc), 60))])
        elif isinstance(node.func, ast.Subscript):
            self.out["dynamic"].append([node.lineno, "computed call: " + self.seg(node.func, 80) + "(...)"])
        self.generic(node)

    def followed(self, node, root, param_root):
        """What the post-pass needs to follow a call: argument values, names given as arguments, the parameter that is called."""
        out = {}
        if param_root:
            v = self.val(node.func)
            if v["k"] == "param":
                out["param"] = [v["index"], v["path"][-1] if v["path"] else v["name"]]
        refs = [[i, None, dotted(a)] for i, a in enumerate(node.args) if isinstance(a, (ast.Name, ast.Attribute)) and dotted(a)]
        refs += [[None, k.arg, dotted(k.value)] for k in node.keywords if k.arg and isinstance(k.value, (ast.Name, ast.Attribute)) and dotted(k.value)]
        if refs:
            out["refs"] = refs
        module = self.module_of(root or "").split(".")[0]
        if root and not param_root and module not in STDLIB and root not in BUILTIN_NAMES and (node.args or node.keywords):
            out["args"] = [UNKNOWN if isinstance(a, ast.Starred) else self.val(a) for a in node.args[:6]]
            if node.keywords:
                out["named"] = {k.arg or "**": self.val(k.value) for k in node.keywords[:12]}
        return out or None

    def fact_count(self):
        o = self.out
        return len(o["data"]) + len(o["http"]) + len(o["messaging"]) + len(o["routes"]) + len(o["mounts"]) + len(o["jobs"]) + len(o["cli"]) + len(o["env"])

    def msg(self, kind, channel, via, node, ident=None, handler=None, scope=None):
        self.out["messaging"].append({"kind": kind, "channel": channel, "via": via, "line": node.lineno,
                                      "scope": scope if scope is not None else self.sym_scope(), "channelIdent": ident, "handler": handler})

    def data(self, kind, target, statement, via, node, sql=None, redis_op=None):
        self.out["data"].append({"kind": kind, "target": target, "statement": statement, "via": via, "line": node.lineno,
                                 "scope": self.sym_scope(), "sql": sql, "redisOp": redis_op})

    def http(self, method, url_node, via, node, receiver=None, client=None):
        """`method` is text, an expression, or None when it is not known."""
        self.out["http"].append({"method": method if isinstance(method, str) else None, "methodVal": None if method is None or isinstance(method, str) else self.val(method),
                                 "url": self.strval(url_node), "address": self.val(url_node), "base": self.origin_detail.get(receiver) if receiver else None,
                                 "via": via, "line": node.lineno, "scope": self.sym_scope(), "client": client})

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
        client = croot if croot in HTTP_CLIENTS and len(parts) == 2 and parts[0] == root_name(node.func) else origin[5:] if origin and origin.startswith("http:") else None
        if client and last in HTTP_LIB_METHODS:
            receiver = None if croot in HTTP_CLIENTS else recv
            if last in ("request", "stream"):
                self.http((const_str(a0) or "").upper() or a0 or kw(node, "method"), args[1] if len(args) > 1 else kw(node, "url"), client, node, receiver)
            else:
                self.http(last.upper(), a0 if a0 is not None else kw(node, "url"), client, node, receiver)
            return
        if last in HTTP_LIB_METHODS and recv and not origin and a0 is not None and len(args) <= 2 and "(" not in recv and "[" not in recv and root_name(node.func) not in self.scope.params and (last != "get" or len(args) == 1):
            # a client made elsewhere: client = self._http(); client.get(url). Kept when it comes from an HTTP package
            by_name = last in ("request", "stream")
            self.http((a0 if by_name else last.upper()), (args[1] if len(args) > 1 else None) if by_name else a0, "httpx", node, None, client=recv)
        if canon.endswith("urlopen") or canon in ("urllib.request.Request",):
            self.http(const_str(kw(node, "method")) or kw(node, "method") or "GET", a0, "urllib", node)
            return

        # ---- LangGraph graph construction
        g = self.graphs.get(recv)
        if g is not None:
            if last == "add_node":
                if len(args) >= 2:
                    g["nodes"].append({"name": self.strval(args[0]) or self.seg(args[0], 40), "fn": self.named_ref(args[1]) or self.seg(args[1], 60), "line": node.lineno})
                elif a0 is not None:
                    name = self.named_ref(a0) or self.seg(a0, 40)
                    g["nodes"].append({"name": name.split(".")[-1], "fn": name, "line": node.lineno})
            elif last == "add_edge" and len(args) >= 2:
                g["edges"].append([self.node_name(args[0]), self.node_name(args[1])])
            elif last == "add_conditional_edges" and len(args) >= 2:
                targets = []
                m = args[2] if len(args) > 2 else kw(node, "path_map")
                if isinstance(m, ast.Dict):
                    targets = [self.node_name(v) for v in m.values]
                elif isinstance(m, (ast.List, ast.Tuple)):
                    targets = [self.node_name(v) for v in m.elts]
                g["conditional"].append({"from": self.node_name(args[0]), "router": self.named_ref(args[1]) or self.seg(args[1], 60), "targets": targets, "line": node.lineno})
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
            self.out["cli"].append(self.with_help({"name": prog or stem, "framework": "argparse", "handler": scope, "line": node.lineno}, kw(node, "description")))
            return
        if last == "add_parser" and recv in self.subparsers:
            self.subcommand_entry(node)
            return
        if last == "add_typer" and a0 is not None and dotted(a0):
            self.out["cliGroups"].append([dotted(a0), self.strval(kw(node, "name"))])
            return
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

        # ---- pages filled in and sent
        page = self.page_sent(last, canon, node, args)
        if page:
            self.out["templates"].append([page, node.lineno, scope])
            if last != "get_template":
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
        if last == "add_middleware" and a0 is not None and recv in self.routers:
            self.out["appMiddleware"].append([recv, self.seg(a0, 60), node.lineno])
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
        if self.orm_call(node, parts, last, recv, origin):
            return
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
        if last == "open" and recv and callee not in ("io.open", "codecs.open", "os.open"):
            # path.open("w", encoding="utf-8"): a mode or an encoding tells it from Image.open(file) and dialog.open()
            mode = self.strval(a0) if a0 is not None else self.strval(kw(node, "mode"))
            if (mode and FILE_MODE.match(mode)) or (a0 is None and kw(node, "encoding") is not None):
                write = bool(mode) and any(c in mode for c in "wax+")
                self.data("write" if write else "read", self.strval(node.func.value), "Path.open(" + (mode or "r") + ")", "open", node)
                return
        if last in ("read_text", "read_bytes", "write_text", "write_bytes") and recv:
            self.path_call(node, last)
            return
        if last == "savefig" and recv:
            self.data("write", self.strval(a0) or self.strval(kw(node, "fname")), "savefig", "open", node)
            return
        if last == "ParquetFile" and self.uses("pyarrow"):
            self.data("read", self.strval(a0) or self.strval(kw(node, "source")), "ParquetFile", "pandas", node)
            return
        if canon in ("os.remove", "os.unlink", "os.rmdir", "os.removedirs", "shutil.rmtree", "os.replace", "os.rename", "shutil.move", "shutil.copy", "shutil.copy2", "shutil.copyfile", "shutil.copytree"):
            moves = last in ("replace", "rename", "move", "copy", "copy2", "copyfile", "copytree")
            self.data("write", self.strval(args[1]) if moves and len(args) > 1 else self.strval(a0), canon, "open", node)
            return
        if last in ("unlink", "rmdir") and recv and not args:
            self.data("write", self.strval(node.func.value), "Path." + last, "open", node)
            return
        if last in ("replace", "rename") and recv and len(args) == 1 and not node.keywords and self.uses("pathlib") and not isinstance(a0, (ast.Dict, ast.List, ast.Constant)):
            # str.replace takes two arguments: with one it is Path.replace(target)
            self.data("write", self.strval(a0), "Path." + last, "open", node)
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
        if last in ("create_all", "drop_all") and recv and self.uses("sqlalchemy", "sqlmodel", "flask_sqlalchemy") and re.search(r"(^|\.)(metadata|db)$", recv):
            # makes (or removes) every table the code describes
            self.data("write", None, recv + "." + last, "sqlalchemy", node)
            return
        if self.uses("pymongo", "motor") and last in MONGO_OPS:
            tgt = parts[-2] if len(parts) >= 3 else None
            if isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Subscript):
                tgt = self.strval(node.func.value.slice if not hasattr(ast, "Index") or not isinstance(node.func.value.slice, getattr(ast, "Index")) else node.func.value.slice.value)
            write = re.match(r"^(insert|update|delete|replace|bulk|find_one_and)", last) is not None
            self.data("write" if write else "read", tgt, (tgt or recv) + "." + last, "pymongo", node)
            return

    # ------------------------------------------------------------------ rows of the database
    def note_rows(self, target, value):
        """`user = User(...)`, `for post in Post.objects.all()`: which table the rows behind a name belong to"""
        scope = self.sym_scope()
        if isinstance(target, ast.Name):
            model = self.model_of(value)
            if model:
                self.rows[(scope, target.id)] = model
            else:
                self.rows.pop((scope, target.id), None)
        elif isinstance(target, ast.Attribute) and isinstance(target.value, ast.Name):
            model = self.rows.get((scope, target.value.id))
            if model and model not in self.changed.setdefault(scope, []):
                self.changed[scope].append(model)

    def links_of(self, node):
        """a.b(x).c -> [("a", None), ("b", call), ("c", None)]; empty when it does not start with a name"""
        out = []
        call = None
        while True:
            if isinstance(node, ast.Await):
                node = node.value
            elif isinstance(node, ast.Call):
                call, node = node, node.func
            elif isinstance(node, ast.Subscript):
                call, node = None, node.value
            elif isinstance(node, ast.Attribute):
                out.append((node.attr, call))
                call, node = None, node.value
            elif isinstance(node, ast.Name):
                out.append((node.id, call))
                return out[::-1]
            else:
                return []

    def model_of(self, node, depth=0):
        """The class whose rows an expression gives: User(...), select(User)..., User.query..., a name that holds one."""
        if node is None or depth > 6:
            return None
        if isinstance(node, (ast.List, ast.Tuple)):
            return self.model_of(node.elts[0], depth + 1) if node.elts else None
        if isinstance(node, (ast.ListComp, ast.GeneratorExp)):
            return self.model_of(node.elt, depth + 1)
        links = self.links_of(node)
        if not links:
            return None
        first = links[0][0]
        if first == "self" and len(links) == 1:
            return (self.enclosing_class() or "").split(".")[-1] or None
        held = self.rows.get((self.sym_scope(), first))
        if held and all(call is not None and name in QUERY_STEPS for name, call in links[1:]):
            return held
        if held and len(links) == 2 and links[1][0] == "save" and re.search(r"(Form|Serializer)$", held):
            return held  # post = form.save(commit=False)
        for i, (name, call) in enumerate(links):
            if i and name in ("objects", "query") and call is None and CLASS_NAME.match(links[i - 1][0]):
                return links[i - 1][0]
            if call is not None and name in TAKES_CLASS:
                for a in call.args[:3]:
                    found = self.model_in(a, depth + 1)
                    if found:
                        return found
        return first if links[0][1] is not None and len(links) == 1 and CLASS_NAME.match(first) else None

    def model_in(self, node, depth):
        """the class named by an argument: select(User), select(User.name), get(User, id), scalars(select(User))"""
        links = self.links_of(node)
        if links and all(call is None for _, call in links):
            known = [name for name, _ in links if CLASS_NAME.match(name)]
            if known:
                return known[0]
        return self.model_of(node, depth)

    def orm_call(self, node, parts, last, recv, origin):
        """Rows that are read, saved or removed through SQLAlchemy or Django. True when the call was one of those."""
        a0 = node.args[0] if node.args else None
        ops = (last,) + self.after.get(id(node), ())
        scope = self.sym_scope()

        def write(target, statement, via):
            self.saved.add(scope)
            self.data("write", target, statement, via, node)
            return True

        # User.query.filter_by(...).first(), Post.objects.filter(...).delete()
        if len(parts) >= 3 and "(" not in recv and CLASS_NAME.match(parts[-3]):
            model = parts[-3]
            if parts[-2] == "objects" and (last in DJANGO_READ or last in DJANGO_WRITE):
                done = next((op for op in ops if op in DJANGO_WRITE), None)
                if done:
                    return write(model, model + ".objects." + done, "django-orm")
                self.data("read", model, model + ".objects." + last, "django-orm", node)
                return True
            if parts[-2] == "query" and last in MODEL_QUERY:
                done = next((op for op in ops if op in ("delete", "update")), None)
                if done:
                    return write(model, model + ".query." + done, "sqlalchemy")
                self.data("read", model, model + ".query." + last, "sqlalchemy", node)
                return True
        if last in ("get_object_or_404", "get_list_or_404") and a0 is not None:
            self.data("read", self.model_in(a0, 0), last, "django-orm", node)
            return True
        # post.save(), post.delete(), form.save()
        if self.uses("django", "rest_framework") and len(parts) == 2 and last in ("save", "delete", "asave", "adelete"):
            model = self.rows.get((scope, parts[0]))
            if model and not re.search(r"(Form|FormSet|Serializer)$", model):
                return write(model, model + "." + last.lstrip("a"), "django-orm")
            if last == "save" and (model or re.search(r"(form|serializer)$", parts[0], re.I)):
                return write(model, "form.save", "django-orm")  # the form says which table (see formModels)
        library = self.uses("sqlalchemy", "sqlmodel", "flask_sqlalchemy")
        if self.canon(recv or "") in ("flask.session", "quart.session"):
            return False
        if library and recv == "db" and last in ("get_or_404", "first_or_404", "one_or_404", "paginate") and a0 is not None:
            self.data("read", self.model_in(a0, 0), "db." + last, "sqlalchemy", node)
            return True
        if not (recv and (re.search(r"(^|\.)db\.session$", recv) or (library and (origin == "sqlalchemy-session" or re.search(r"(^|\.)(session|Session|db|sess)$", recv))))):
            return False
        if last in ("add", "add_all", "delete", "merge", "bulk_save_objects", "bulk_insert_mappings"):
            return write(self.model_in(a0, 0), "session." + last, "sqlalchemy")
        if last in ("commit", "flush"):
            changed = self.changed.pop(scope, [])
            for model in changed:
                write(model, "session." + last, "sqlalchemy")
            if not changed:
                # what is saved was said where it was handed over
                self.data("write", None, last if scope in self.saved else "session." + last, "sqlalchemy", node)
            return True
        if last in ("execute", "query", "get", "get_one", "scalars", "scalar", "exec"):
            asked = next((name for name, call in self.links_of(a0) if call is not None and name in ("select", "insert", "update", "delete")), None)
            target = self.model_in(a0, 0)
            if last == "execute" and not asked and not target:
                return False
            done = asked if asked in ("insert", "update", "delete") else next((op for op in ops[1:] if op in ("delete", "update")), None) if last == "query" else None
            if done:
                return write(target, "session." + done, "sqlalchemy")
            self.data("read", target, "session." + last, "sqlalchemy", node)
            return True
        return False

    def path_call(self, node, method):
        self.data("read" if method.startswith("read") else "write", self.strval(node.func.value), "Path." + method, "open", node)

    def uses_prefix(self, prefix):
        return any(m == prefix or m.startswith(prefix + ".") for m in self.imported)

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

    def page_sent(self, last, canon, node, args):
        """the page of render_template("list.html"), render(request, "list.html"), TemplateResponse(request, "list.html")"""
        if last not in ("render_template", "render", "render_to_response", "render_to_string", "TemplateResponse", "get_template"):
            return None
        if last == "render" and not self.uses("django"):
            return None
        for a in list(args[:2]) + [kw(node, "name"), kw(node, "template_name"), kw(node, "template_name_or_list")]:
            text = self.strval(a) if a is not None else None
            if text and re.search(r"\.\w+$", text):
                return text
        return None

    def add_route_call(self, node, method, path, view, router_var, framework):
        if path is None:
            return
        if framework == "django" and not path.startswith("/"):
            pass
        hd = self.named_ref(view) or self.seg(view, 60)
        hd = re.sub(r"\.as_view\(\.\.\.\)$", "", hd)
        rinfo = self.routers.get(router_var) or {}
        self.out["routes"].append({
            "method": method, "rawPath": path, "ownPrefix": rinfo.get("prefix") or "", "overridable": bool(rinfo.get("overridable")),
            "handler": hd, "handlerIsSymbol": False, "line": node.lineno, "framework": framework,
            "routerVar": router_var, "routerScope": "" if (router_var in self.module_vars or router_var == "__urls__" or not self.in_function()) else (self.sym_scope() or ""),
            "middleware": [], "handlerText": self.seg(view, 80), "name": self.strval(kw(node, "name") or kw(node, "endpoint")),
        })

    def node_name(self, n):
        if isinstance(n, ast.Name) and n.id in self.loop_values:
            n = self.loop_values[n.id]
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
    # "replace": a lone surrogate in one string literal must not cost the whole batch
    sys.stdout.buffer.write(json.dumps(results, ensure_ascii=False).encode("utf-8", "replace"))
    sys.stdout.flush()


if __name__ == "__main__":
    main()

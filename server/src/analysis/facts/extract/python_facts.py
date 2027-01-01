"""Reads facts from Python source with the standard library's parser. Started by python.ts.

Only ast.parse is used: the code being read is never imported, compiled or run. Input (stdin, UTF-8 JSON) is a list
of {"path", "chunks"}; a notebook has one chunk per code cell. Output is a list of ModuleIr objects (see ir.ts).
"""
import ast
import json
import re
import sys

FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)
LOOPS = (ast.For, ast.AsyncFor, ast.ListComp, ast.SetComp, ast.GeneratorExp, ast.DictComp)
MAX_ITEMS = 200

UNKNOWN = {"k": "unknown"}
NONE = {"k": "none"}
HERE = {"k": "here"}

SAME_VALUE_CALLS = {
    "os.fspath", "str", "int", "float", "os.path.abspath", "os.path.realpath", "os.path.expanduser", "os.path.normpath",
    "urllib.parse.quote", "list", "tuple", "sorted", "reversed", "set", "shutil.which",
}
SAME_VALUE_METHODS = {"resolve", "expanduser", "absolute", "strip", "rstrip", "lstrip", "as_posix"}
TEMP_CALLS = {"tempfile.mkdtemp", "tempfile.gettempdir", "tempfile.mkstemp", "tempfile.TemporaryDirectory", "tempfile.NamedTemporaryFile"}
PATH_CLASSES = {"pathlib.Path", "pathlib.PurePath", "pathlib.PurePosixPath"}

PANDAS_READ = {"read_csv", "read_parquet", "read_json", "read_excel", "read_table", "read_pickle", "read_feather"}
WRITES_FIRST_ARGUMENT = {"to_csv", "to_parquet", "to_json", "to_excel", "to_pickle", "to_feather", "savefig", "save_pretrained", "save_model", "write_csv", "write_parquet"}
READS_FIRST_ARGUMENT = {"numpy.load", "numpy.loadtxt", "numpy.genfromtxt", "joblib.load", "torch.load", "PIL.Image.open", "gzip.open", "codecs.open", "io.open"}
SAVES_FIRST_ARGUMENT = {"numpy.save", "numpy.savez", "numpy.savez_compressed", "numpy.savetxt"}
SAVES_SECOND_ARGUMENT = {"joblib.dump", "torch.save"}
DELETES = {"os.remove", "os.unlink", "shutil.rmtree", "os.rmdir"}
STARTS_PROGRAM = {
    "subprocess.run", "subprocess.Popen", "subprocess.call", "subprocess.check_call", "subprocess.check_output", "subprocess.getoutput",
    "os.system", "os.popen", "asyncio.create_subprocess_exec", "asyncio.create_subprocess_shell", "os.execv", "os.execvp",
}
WHOLE_LINE_PROGRAM = {"os.system", "os.popen", "asyncio.create_subprocess_shell", "subprocess.getoutput"}
HTTP_LIBRARIES = {"httpx", "httpx2", "requests", "aiohttp", "urllib.request", "urllib3"}
HTTP_CLIENTS = {"Client", "AsyncClient", "Session", "ClientSession", "PoolManager"}
HTTP_VERBS = {"get", "post", "put", "patch", "delete", "head", "request", "stream", "urlopen", "urlretrieve"}
# httpx, aiohttp and urllib3 stop waiting on their own; requests and urllib wait for ever unless told otherwise
WAITS_FOREVER = {"requests", "urllib.request"}
RUNS_SQL = {"execute", "executemany", "executescript", "text", "read_sql", "read_sql_query", "query"}
# call -> the argument that says where the files it fetches from the internet are kept
FETCHES_INTO = {
    "huggingface_hub.snapshot_download": ("local_dir", "cache_dir"), "huggingface_hub.hf_hub_download": ("local_dir", "cache_dir"), "datasets.load_dataset": ("cache_dir",),
    "urllib.request.urlretrieve": ("filename", 1), "wget.download": ("out", 1), "gdown.download": ("output", 1), "gdown.download_folder": ("output",), "torch.hub.download_url_to_file": ("dst", 1),
}
FETCHES_FOLDER = {"huggingface_hub.snapshot_download", "huggingface_hub.hf_hub_download", "datasets.load_dataset", "gdown.download_folder"}
MODEL_LOADERS = {"from_pretrained", "snapshot_download", "hf_hub_download", "SentenceTransformer", "CrossEncoder", "TextEmbedding", "TextCrossEncoder", "WhisperModel"}
SETTINGS_READERS = {"starlette.config.Config", "environs.Env", "environ.Env"}

SQL = re.compile(r"^\s*(--[^\n]*\n\s*)*(SELECT|INSERT|UPDATE|DELETE|REPLACE|CREATE|WITH|ALTER|DROP|MERGE|TRUNCATE|COPY)\b", re.I)
AI_CALL = re.compile(
    r"(^|\.)(messages|responses|completions|embeddings|images|speech|transcriptions)\.(create|stream|parse|count_tokens|generate|edit)$|\.messages\.batches\.create$"
    r"|(^|\.)generate_content(_async|_stream)?$|^ollama\.(chat|generate|embed)$|^litellm\.a?(completion|embedding)$|\.ChatCompletion\.a?create$"
)
MODEL_NAME = re.compile(
    r"^(claude-[a-z0-9.-]*\d[a-z0-9.-]*|gpt-[a-z0-9.-]+|o[1-9](-mini|-preview|-pro)?|gemini-\d[a-z0-9.-]*|text-embedding-[a-z0-9-]+"
    r"|(BAAI|Qwen|microsoft|meta-llama|mistralai|google|sentence-transformers|Xenova|openai|intfloat|facebook|cross-encoder|distilbert|answerdotai|deepseek-ai|nomic-ai)/[\w.-]+)$"
)
WEB_ADDRESS = re.compile(r"\b(https?|wss?)://([A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)(:\d+)?([^\s\"'<>)\]`]*)")
PROMPT_NAME = re.compile(r"^_*(SYSTEM|PROMPT|INSTRUCTIONS)(_[A-Z0-9]+)*$|_(SYSTEM|PROMPT|INSTRUCTIONS)$")
PROMPT_MIN_CHARS = 40
DEFAULT_PARAM = re.compile(r"^(default\w*|fallback|dflt|d)$")
FILE_MODE = re.compile(r"^[rwaxbt+]+$")
COMMON_TYPES = {"Integer", "BigInteger", "SmallInteger", "String", "Text", "Boolean", "Float", "Numeric", "Date", "DateTime", "Time", "JSON", "LargeBinary", "Enum", "Uuid", "UUID"}


def dotted(e):
    """`a.b.c` for a chain of names, `a.b().c` keeps the call, None for anything else."""
    if isinstance(e, ast.Name):
        return e.id
    if isinstance(e, ast.Attribute):
        owner = dotted(e.value)
        return owner + "." + e.attr if owner else None
    if isinstance(e, ast.Call):
        callee = dotted(e.func)
        return callee + "()" if callee else None
    return None


def text_of(e):
    return e.value if isinstance(e, ast.Constant) and isinstance(e.value, str) else None


def source(e):
    """the expression as written; Python 3.8 cannot give it back"""
    return re.sub(r"\s+", " ", ast.unparse(e))[:160] if hasattr(ast, "unparse") else ""


def key_of(subscript):
    """what stands between the brackets (Python 3.8 wraps it once more)"""
    s = subscript.slice
    return s.value if type(s).__name__ == "Index" else s


def is_plain(e):
    """a number, True or False, or a list of plain values: shown the way it is written"""
    if isinstance(e, ast.Constant):
        return isinstance(e.value, (int, float)) and e.value is not None
    if isinstance(e, ast.UnaryOp):
        return is_plain(e.operand)
    if isinstance(e, ast.BinOp):
        return is_plain(e.left) and is_plain(e.right)
    if isinstance(e, (ast.List, ast.Tuple)):
        return bool(e.elts) and all(is_plain(x) or text_of(x) is not None for x in e.elts)
    return False


def keyword(call, name):
    return next((k.value for k in call.keywords if k.arg == name), None)


class Module:
    def __init__(self, path, tree):
        self.tree = tree
        self.imports = {}
        self.exports_from = []
        self.functions = []
        self.index = {}
        self.parent = {}
        self.constants = {}
        self.fields = {}
        self.calls = []
        self.env_names = set()
        self.readers = set()
        self.clients = {}
        # argparse: option -> default, and the names that hold what the person typed
        self.options = {}
        self.typed = set()
        self.docstrings = set()
        self.facts = {k: [] for k in (
            "settings", "settingWrites", "settingHelpers", "workerSettings", "files", "addresses", "requests", "programs", "listens", "databases",
            "tables", "tableUses", "sql", "browser", "aiCalls", "loadedModels", "modelNames", "prompts", "risks", "ownServers", "opens", "devices")}
        self.path = path

    def read(self):
        for n in ast.walk(self.tree):
            for c in ast.iter_child_nodes(n):
                self.parent[c] = n
            if isinstance(n, ast.Expr) and isinstance(n.value, ast.Constant):
                self.docstrings.add(n.value)
        self.read_imports()
        self.read_functions(self.tree, None, None)
        self.find_special_names()
        self.read_names()
        self.read_facts()
        return {
            "path": self.path, "language": "python", "error": None, "imports": self.imports, "exportsFrom": self.exports_from, "constants": self.constants, "fields": self.fields,
            "functions": self.functions, "calls": self.calls, "facts": self.facts,
        }

    # ---- names -------------------------------------------------------------------------------------------------

    def read_imports(self):
        for n in ast.walk(self.tree):
            if isinstance(n, ast.ImportFrom):
                for a in n.names:
                    if a.name == "*":
                        self.exports_from.append({"from": n.module or "", "level": n.level})
                    else:
                        self.imports[a.asname or a.name] = {"from": n.module or "", "name": a.name, "level": n.level}
            elif isinstance(n, ast.Import):
                for a in n.names:
                    whole = a.name if a.asname else a.name.split(".")[0]
                    self.imports[a.asname or whole] = {"from": whole, "name": None, "level": 0}

    def read_functions(self, n, scope, cls):
        for c in ast.iter_child_nodes(n):
            inner, inner_cls = scope, cls
            if isinstance(c, FUNCTIONS):
                inner = len(self.functions)
                self.index[c] = inner
                method = isinstance(n, ast.ClassDef)
                self.functions.append({"name": getattr(c, "name", ""), "parent": scope, "cls": cls if method else None, "params": [], "locals": {}, "returns": []})
            elif isinstance(c, LOOPS):
                inner = len(self.functions)
                self.index[c] = inner
                self.functions.append({"name": "", "parent": scope, "block": True, "cls": None, "params": [], "locals": {}, "returns": []})
            elif isinstance(c, ast.ClassDef):
                inner_cls = c.name
            self.read_functions(c, inner, inner_cls)

    def find_special_names(self):
        """names that stand for os.environ, for a settings reader or for an HTTP client"""
        for n in ast.walk(self.tree):
            value, names = None, []
            if isinstance(n, ast.Assign):
                value, names = n.value, [dotted(t) for t in n.targets]
            elif isinstance(n, ast.AnnAssign):
                value, names = n.value, [dotted(n.target)]
            elif isinstance(n, (ast.With, ast.AsyncWith)):
                for item in n.items:
                    self.note_client(item.context_expr, [dotted(item.optional_vars)] if item.optional_vars else [])
            elif isinstance(n, ast.Call):
                self.note_option(n)
            elif isinstance(n, FUNCTIONS):
                args = n.args.args[len(n.args.args) - len(n.args.defaults):]
                for a, d in list(zip(args, n.args.defaults)) + list(zip(n.args.kwonlyargs, n.args.kw_defaults)):
                    if d is not None and self.full(d) == "os.environ":
                        self.env_names.add(a.arg)
                for a in n.args.args + n.args.kwonlyargs:
                    library = self.client_library(a.annotation) if a.annotation is not None else None
                    if library:
                        self.clients[a.arg] = library
            if value is None:
                continue
            for part in value.values if isinstance(value, ast.BoolOp) else [value]:
                if self.full(part) == "os.environ":
                    self.env_names.update(x for x in names if x)
                if isinstance(part, ast.Call) and self.full(part.func) in SETTINGS_READERS:
                    self.readers.update(x for x in names if x)
                self.note_client(part, names)
                if self.is_typed(part):
                    self.typed.update(x for x in names if x)

    def note_option(self, n):
        """parser.add_argument("--out", default="results")"""
        if not isinstance(n.func, ast.Attribute) or n.func.attr != "add_argument":
            return
        names = [text_of(a) for a in n.args if text_of(a)]
        name = text_of(keyword(n, "dest")) or next((x for x in names if x.startswith("--")), names[0] if names else None)
        if name:
            self.options.setdefault(name.lstrip("-").replace("-", "_"), []).append(keyword(n, "default"))

    @staticmethod
    def is_typed(e):
        return isinstance(e, ast.Call) and isinstance(e.func, ast.Attribute) and e.func.attr == "parse_args"

    def client_library(self, e):
        name = self.full(e) or ""
        library, _, last = name.rpartition(".")
        return library if library in HTTP_LIBRARIES and last in HTTP_CLIENTS else None

    def note_client(self, value, names):
        library = self.client_library(value.func) if isinstance(value, ast.Call) else None
        if library:
            for x in names:
                if x:
                    self.clients[x] = library

    def full(self, e):
        """the dotted name with its import written out: `Path` -> `pathlib.Path`"""
        name = dotted(e)
        if not name:
            return None
        head, _, rest = name.partition(".")
        called = head.endswith("()")
        i = self.imports.get(head[:-2] if called else head)
        if not i or i["level"]:
            return name
        whole = i["from"] + ("." + i["name"] if i["name"] else "") + ("()" if called else "")
        return whole + ("." + rest if rest else "")

    def scope_of(self, n):
        """the function or loop around `n`"""
        while n in self.parent:
            n = self.parent[n]
            if n in self.index:
                return self.index[n]
        return None

    def function_of(self, n):
        scope = self.scope_of(n)
        while scope is not None and self.functions[scope].get("block"):
            scope = self.functions[scope]["parent"]
        return scope

    def class_of(self, n):
        """the class whose body `n` stands in directly"""
        owner = self.parent.get(n)
        return owner if isinstance(owner, ast.ClassDef) else None

    def add_name(self, scope, name, value):
        names = self.constants if scope is None else self.functions[scope]["locals"]
        names.setdefault(name, []).append(value)

    def add_field(self, cls, name, value, scope):
        self.fields.setdefault(cls, {}).setdefault(name, []).append({"v": value, "scope": scope})

    def read_names(self):
        for n in ast.walk(self.tree):
            if isinstance(n, ast.Assign):
                for t in n.targets:
                    self.assign(n, t, n.value)
            elif isinstance(n, ast.AnnAssign) and n.value is not None:
                self.assign(n, n.target, n.value)
            elif isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name) and self.class_of(n) is not None:
                # `data_dir: Path` in a dataclass: the value comes with the call that builds it
                self.fields.setdefault(self.class_of(n).name, {}).setdefault(n.target.id, [])
            elif isinstance(n, ast.NamedExpr):
                self.assign(n, n.target, n.value)
            elif isinstance(n, (ast.For, ast.AsyncFor, ast.comprehension)) and isinstance(n.target, ast.Name):
                # a loop variable belongs to its loop, so two loops over different things are not mixed up
                self.add_name(self.scope_of(n) if isinstance(n, ast.comprehension) else self.index[n], n.target.id, {"k": "each", "of": self.lower(n.iter)})
            elif isinstance(n, (ast.With, ast.AsyncWith)):
                for item in n.items:
                    if isinstance(item.optional_vars, ast.Name) and isinstance(item.context_expr, ast.Call) and self.full(item.context_expr.func) == "tempfile.TemporaryDirectory":
                        self.add_name(self.function_of(n), item.optional_vars.id, {"k": "place", "v": "<temp>"})
            elif isinstance(n, FUNCTIONS):
                self.read_function(n)

    def assign(self, n, target, value):
        if isinstance(target, (ast.Tuple, ast.List)) and isinstance(value, (ast.Tuple, ast.List)) and len(target.elts) == len(value.elts):
            for t, v in zip(target.elts, value.elts):
                self.assign(n, t, v)
            return
        cls = self.class_of(n)
        if isinstance(target, ast.Name) and cls is not None:
            self.add_field(cls.name, target.id, self.lower(self.field_default(value)), self.scope_of(n))
        elif isinstance(target, ast.Name):
            self.add_name(self.function_of(n), target.id, self.lower(value))
        elif isinstance(target, ast.Attribute) and isinstance(target.value, ast.Name) and target.value.id == "self":
            scope = self.function_of(n)
            owner = self.functions[scope]["cls"] if scope is not None else None
            if owner:
                self.add_field(owner, target.attr, self.lower(value), scope)

    def field_default(self, value):
        """Field(default=x) and field(default=x) stand for x"""
        if isinstance(value, ast.Call) and (dotted(value.func) or "").split(".")[-1].lower() == "field":
            return keyword(value, "default") or (value.args[0] if value.args else ast.Constant(value=None))
        return value

    def read_function(self, n):
        fn = self.functions[self.index[n]]
        positional = n.args.posonlyargs + n.args.args
        defaults = [None] * (len(positional) - len(n.args.defaults)) + list(n.args.defaults)
        pairs = list(zip(positional, defaults)) + list(zip(n.args.kwonlyargs, n.args.kw_defaults))
        if fn["cls"] and pairs and pairs[0][0].arg in ("self", "cls"):
            pairs = pairs[1:]
        fn["params"] = [{"name": a.arg, "default": None if d is None else self.lower(d)} for a, d in pairs]
        if isinstance(n, ast.Lambda):
            fn["returns"].append(self.lower(n.body))
            return
        for r in ast.walk(n):
            if isinstance(r, ast.Return) and r.value is not None and self.function_of(r) == self.index[n]:
                fn["returns"].append(self.lower(r.value))
        if fn["cls"] and any((dotted(d) or "").split(".")[-1] in ("property", "cached_property") for d in n.decorator_list):
            for r in fn["returns"]:
                self.add_field(fn["cls"], n.name, r, self.index[n])

    # ---- values ------------------------------------------------------------------------------------------------

    def lower(self, e):
        if isinstance(e, ast.Constant):
            if e.value is None:
                return NONE
            return {"k": "lit", "v": str(e.value)} if isinstance(e.value, (str, int, float)) else UNKNOWN
        if isinstance(e, ast.JoinedStr):
            return {"k": "text", "of": [self.lower(v if isinstance(v, ast.Constant) else v.value) for v in e.values]}
        if isinstance(e, ast.BinOp):
            return self.lower_operator(e)
        if isinstance(e, ast.BoolOp):
            return {"k": "or", "of": [self.lower(v) for v in e.values]} if isinstance(e.op, ast.Or) else UNKNOWN
        if isinstance(e, ast.IfExp):
            return {"k": "or", "of": [self.lower(e.body), self.lower(e.orelse)]}
        if isinstance(e, (ast.NamedExpr, ast.Await)):
            return self.lower(e.value)
        if isinstance(e, ast.Name):
            return HERE if e.id == "__file__" else {"k": "name", "n": e.id}
        if isinstance(e, ast.Attribute):
            return self.lower_attribute(e)
        if isinstance(e, ast.Subscript):
            return self.lower_subscript(e)
        if isinstance(e, (ast.List, ast.Tuple, ast.Set)):
            return {"k": "list", "of": [self.lower(x) for x in e.elts[:MAX_ITEMS]]}
        if isinstance(e, (ast.ListComp, ast.GeneratorExp, ast.SetComp)):
            return {"k": "list", "of": [self.lower(e.elt)]}
        if isinstance(e, ast.Dict):
            return {"k": "object", "of": {text_of(k): self.lower(v) for k, v in list(zip(e.keys, e.values))[:MAX_ITEMS] if text_of(k) is not None}}
        if isinstance(e, ast.Call):
            return self.lower_call(e)
        return UNKNOWN

    def lower_operator(self, e):
        if isinstance(e.op, ast.Div):
            return {"k": "path", "of": [self.lower(e.left), self.lower(e.right)]}
        if isinstance(e.op, ast.Add):
            return {"k": "text", "of": [self.lower(e.left), self.lower(e.right)]}
        if isinstance(e.op, ast.Mod) and text_of(e.left) is not None:
            return self.with_blanks(text_of(e.left), r"%[\d.]*[sdrfx]")
        return UNKNOWN

    @staticmethod
    def with_blanks(text, blank):
        out = []
        for i, piece in enumerate(re.split(blank, text)):
            if i:
                out.append(UNKNOWN)
            out.append({"k": "lit", "v": piece})
        return {"k": "text", "of": out}

    def lower_attribute(self, e):
        if e.attr == "parent":
            return {"k": "up", "of": self.lower(e.value), "by": 1}
        if self.full(e) == "sys.executable":
            return {"k": "lit", "v": "python"}
        if e.attr in self.options and (self.is_typed(e.value) or dotted(e.value) in self.typed):
            # what the option means when nobody types it
            given = [UNKNOWN if d is None else self.lower(d) for d in self.options[e.attr]]
            return given[0] if len(given) == 1 else {"k": "or", "of": given}
        owner = self.lower(e.value)
        return UNKNOWN if owner["k"] == "unknown" else {"k": "get", "of": owner, "n": e.attr}

    def is_env(self, e):
        return self.full(e) == "os.environ" or dotted(e) in self.env_names

    def lower_subscript(self, e):
        key = key_of(e)
        if self.is_env(e.value):
            name = text_of(key)
            return {"k": "setting", "n": name} if name else {"k": "settingNamed", "of": self.lower(key)}
        if isinstance(e.value, ast.Attribute) and e.value.attr == "parents" and isinstance(key, ast.Constant) and isinstance(key.value, int):
            return {"k": "up", "of": self.lower(e.value.value), "by": key.value + 1}
        if text_of(key) is not None:
            return {"k": "get", "of": self.lower(e.value), "n": text_of(key)}
        if isinstance(key, ast.Constant) and type(key.value) is int and key.value >= 0:
            return {"k": "get", "of": self.lower(e.value), "n": str(key.value)}
        return UNKNOWN

    def lower_call(self, e):
        name = self.full(e.func) or ""
        if name in PATH_CLASSES or name == "os.path.join" or name == "posixpath.join":
            if not e.args:
                return {"k": "place", "v": "."}
            return self.lower(e.args[0]) if len(e.args) == 1 else {"k": "path", "of": [self.lower(a) for a in e.args]}
        if name in SAME_VALUE_CALLS and len(e.args) >= 1:
            return self.lower(e.args[0])
        if name == "os.path.dirname" and e.args:
            return {"k": "up", "of": self.lower(e.args[0]), "by": 1}
        if name in ("typer.Option", "typer.Argument") and e.args:
            return self.lower(e.args[0])
        if name in TEMP_CALLS:
            return {"k": "place", "v": "<temp>"}
        if name == "pathlib.Path.home":
            return {"k": "place", "v": "~"}
        if name in ("pathlib.Path.cwd", "os.getcwd"):
            return {"k": "place", "v": "."}
        setting = self.setting_call(e)
        if setting:
            read = {"k": "setting", "n": setting[0]} if setting[0] else {"k": "settingNamed", "of": self.lower(e.args[0])}
            return read if setting[1] is None else {"k": "or", "of": [read, self.lower(setting[1])]}
        if name.split(".")[-1] in ("Field", "field"):
            return self.lower(self.field_default(e))
        if isinstance(e.func, ast.Attribute):
            found = self.lower_method(e, e.func)
            if found:
                return found
        f = self.lower(e.func)
        if f["k"] not in ("name", "get"):
            return UNKNOWN
        return {"k": "call", "f": f, "a": [self.lower(a) for a in e.args], "kw": {k.arg: self.lower(k.value) for k in e.keywords if k.arg}}

    def lower_method(self, e, func):
        name, owner = func.attr, func.value
        if name in SAME_VALUE_METHODS:
            return self.lower(owner)
        if name == "joinpath":
            return {"k": "path", "of": [self.lower(owner)] + [self.lower(a) for a in e.args]}
        if name == "with_name" and e.args:
            return {"k": "path", "of": [{"k": "up", "of": self.lower(owner), "by": 1}, self.lower(e.args[0])]}
        if name == "with_suffix" and e.args:
            return {"k": "ending", "of": self.lower(owner), "v": self.lower(e.args[0])}
        if name == "format" and text_of(owner) is not None:
            return self.with_blanks(text_of(owner), r"\{[^}]*\}")
        if name in ("glob", "rglob") and e.args:
            return {"k": "list", "of": [{"k": "path", "of": [self.lower(owner), self.lower(e.args[0])]}]}
        if name == "iterdir":
            return {"k": "list", "of": [{"k": "path", "of": [self.lower(owner), {"k": "lit", "v": "*"}]}]}
        return None

    # ---- facts -------------------------------------------------------------------------------------------------

    def at(self, n):
        return {"line": n.lineno, "scope": self.scope_of(n)}

    def add(self, kind, n, **values):
        self.facts[kind].append({**values, **self.at(n)})

    def read_facts(self):
        for n in ast.walk(self.tree):
            if isinstance(n, ast.Call):
                self.read_call(n)
            elif isinstance(n, ast.Subscript) and self.is_env(n.value):
                self.read_environ_item(n)
            elif isinstance(n, ast.Compare) and len(n.ops) == 1 and isinstance(n.ops[0], (ast.In, ast.NotIn)) and self.is_env(n.comparators[0]) and text_of(n.left):
                self.add("settings", n, name=text_of(n.left), aliases=[], how="checked", missing=None, missingText=None)
            elif isinstance(n, ast.ClassDef):
                self.read_class(n)
            elif isinstance(n, (ast.Assign, ast.AnnAssign)):
                self.read_prompt(n)
            elif isinstance(n, ast.JoinedStr):
                self.read_pieces(n)
            elif isinstance(n, ast.Constant) and isinstance(n.value, str) and n not in self.docstrings:
                self.read_string(n)

    def setting_call(self, e):
        """(name or None, default expression or None) when the call reads a setting, else None"""
        name = self.full(e.func) or ""
        reads = name in ("os.getenv", "os.environ.get", "decouple.config") or (isinstance(e.func, ast.Attribute) and e.func.attr == "get" and dotted(e.func.value) in self.env_names)
        called = dotted(e.func) or ""
        reads = reads or called in self.readers or (called.rpartition(".")[0] in self.readers and called.rpartition(".")[2] in ("str", "int", "bool", "float", "list", "url", "path"))
        if not reads or not e.args:
            return None
        return text_of(e.args[0]), (e.args[1] if len(e.args) > 1 else keyword(e, "default"))

    def read_environ_item(self, n):
        key = key_of(n)
        name = text_of(key)
        if not isinstance(n.ctx, ast.Load):
            if name:
                self.facts["settingWrites"].append({"name": name, "line": n.lineno})
            return
        if name is None and self.note_helper(n, key):
            return
        missing, text = self.outer_fallback(n, name)
        self.add("settings", n, name=name, aliases=[], how="read", missing=missing, missingText=text)

    def note_helper(self, n, argument):
        """the function reads the setting named by one of its own parameters"""
        scope = self.function_of(n)
        if scope is None or not isinstance(argument, ast.Name):
            return False
        names = [p["name"] for p in self.functions[scope]["params"]]
        if argument.id not in names:
            return False
        default = next((i for i, p in enumerate(names) if DEFAULT_PARAM.match(p)), None)
        self.facts["settingHelpers"].append({"fn": scope, "nameParam": names.index(argument.id), "defaultParam": default})
        return True

    def outer_fallback(self, n, name):
        """`read(...) or x`, `x if "NAME" not in os.environ else read(...)`"""
        at, p = n, self.parent.get(n)
        while p is not None:
            if isinstance(p, ast.BoolOp) and isinstance(p.op, ast.Or):
                rest = p.values[p.values.index(at) + 1:]
                first = self.lower(rest[0]) if rest else UNKNOWN
                if rest and self.is_only_tested(p) and first["k"] != "setting" and not (first["k"] == "or" and first["of"][0]["k"] == "setting"):
                    return None, None  # bool(os.environ.get("KEY") or saved()): no value stands in for the setting
                if rest:
                    return ({"k": "or", "of": [self.lower(x) for x in rest]} if len(rest) > 1 else self.lower(rest[0])), (source(rest[0]) if len(rest) == 1 and is_plain(rest[0]) else None)
            elif isinstance(p, ast.IfExp) and p.body is at and name and name in source(p.test):
                return self.lower(p.orelse), (source(p.orelse) if is_plain(p.orelse) else None)
            elif not (isinstance(p, ast.Call) and at in p.args[:1] and (self.full(p.func) or "") in {"int", "float", "str", "bool"} | PATH_CLASSES) and not (
                isinstance(p, ast.Attribute) and p.attr in ("strip", "lower", "upper")) and not (isinstance(p, ast.Call) and p.func is at):
                break
            at, p = p, self.parent.get(p)
        return None, None

    def is_only_tested(self, n):
        """is the value only looked at as "there or not"?"""
        p = self.parent.get(n)
        if isinstance(p, ast.Call):
            return n in p.args and dotted(p.func) == "bool"
        if isinstance(p, ast.UnaryOp):
            return isinstance(p.op, ast.Not)
        return isinstance(p, (ast.If, ast.IfExp, ast.While)) and p.test is n

    def read_setting_call(self, n, found):
        name, default = found
        if name is None:
            if not self.note_helper(n, n.args[0]):
                self.add("settings", n, name=None, aliases=[], how="read", missing=None, missingText=None)
            return
        empty = default is None or (isinstance(default, ast.Constant) and default.value in (None, ""))
        missing, text = self.outer_fallback(n, name) if empty else (None, None)
        if missing is None and default is not None:
            missing, text = self.lower(default), (source(default) if is_plain(default) else None)
        self.add("settings", n, name=name, aliases=[], how="read", missing=missing, missingText=text)

    def read_class(self, n):
        bases = [(dotted(b) or "").split(".")[-1] for b in n.bases]
        if "BaseSettings" in bases:
            self.read_settings_class(n)
        if any(b in ("BaseHTTPRequestHandler", "SimpleHTTPRequestHandler") for b in bases):
            self.facts["ownServers"].append({"line": n.lineno})
        self.read_mapped_class(n, bases)

    def settings_prefix(self, n):
        for b in n.body:
            if isinstance(b, ast.Assign) and dotted(b.targets[0]) == "model_config":
                if isinstance(b.value, ast.Call):
                    return text_of(keyword(b.value, "env_prefix")) or ""
                if isinstance(b.value, ast.Dict):
                    return next((text_of(v) or "" for k, v in zip(b.value.keys, b.value.values) if text_of(k) == "env_prefix"), "")
            if isinstance(b, ast.ClassDef) and b.name == "Config":
                return next((text_of(x.value) or "" for x in b.body if isinstance(x, ast.Assign) and dotted(x.targets[0]) == "env_prefix"), "")
        return ""

    def read_settings_class(self, n):
        prefix = self.settings_prefix(n)
        for b in n.body:
            if not isinstance(b, ast.AnnAssign) or not isinstance(b.target, ast.Name) or b.target.id == "model_config" or b.target.id.startswith("_"):
                continue
            names, default = [(prefix + b.target.id).upper()], b.value
            if isinstance(default, ast.Call) and (dotted(default.func) or "").split(".")[-1] == "Field":
                alias = keyword(default, "validation_alias") or keyword(default, "alias") or keyword(default, "env")
                given = [text_of(a) for a in alias.args] if isinstance(alias, ast.Call) else [text_of(alias)]
                names = [x for x in given if x] or names
                default = self.settings_field_default(default)
            if isinstance(default, ast.Constant) and default.value is Ellipsis:
                default = None
            if isinstance(default, ast.Name) and default.id in ("list", "dict", "set", "tuple", "str"):
                default = ast.Constant(value=None)  # default_factory=list: nothing is set
            literal = default.body if isinstance(default, ast.Lambda) else default
            self.add("settings", b, name=names[0], aliases=names[1:], how="class", field=b.target.id, missing=None if default is None else self.lower(literal), missingText=source(literal) if literal is not None and is_plain(literal) else None)

    @staticmethod
    def settings_field_default(call):
        return keyword(call, "default") or keyword(call, "default_factory") or (call.args[0] if call.args else None)

    # tables

    def read_mapped_class(self, n, bases):
        """SQLAlchemy and SQLModel classes, and Django models"""
        name = next((text_of(b.value) for b in n.body if isinstance(b, ast.Assign) and dotted(b.targets[0]) == "__tablename__"), None)
        django = "Model" in bases and any((self.full(b) or "").startswith("django.") for b in n.bases)
        sqlmodel = any(k.arg == "table" and isinstance(k.value, ast.Constant) and k.value.value is True for k in n.keywords)
        # Flask-SQLAlchemy names the table after the class: class ShopItem(db.Model) is "shop_item"
        flask = not django and any((dotted(b) or "").endswith(".Model") for b in n.bases)
        abstract = any(isinstance(b, ast.Assign) and dotted(b.targets[0]) == "__abstract__" for b in n.body)
        if abstract or not (name or django or sqlmodel or flask):
            return
        fields = []
        for b in n.body:
            target = b.targets[0] if isinstance(b, ast.Assign) and len(b.targets) == 1 else b.target if isinstance(b, ast.AnnAssign) else None
            if not isinstance(target, ast.Name) or target.id.startswith("_") or target.id == "model_config":
                continue
            field = self.mapped_field(target.id, b, django, sqlmodel)
            if field:
                fields.append(field)
        if flask and not (name or fields):
            return
        own = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", n.name).lower() if flask else n.name.lower()
        self.facts["tables"].append({"name": name or own, "variable": n.name, "fields": fields, "line": n.lineno})

    def mapped_field(self, name, b, django, sqlmodel):
        call = b.value if isinstance(b.value, ast.Call) else None
        kind = (dotted(call.func) or "").split(".")[-1] if call else ""
        if kind == "relationship" or (not sqlmodel and not call and not isinstance(b, ast.AnnAssign)):
            return None
        if not django and not sqlmodel and kind not in ("Column", "mapped_column") and "Mapped" not in (source(b.annotation) if isinstance(b, ast.AnnAssign) else ""):
            return None
        if django and not kind.endswith(("Field", "Key")):
            return None
        column = call and text_of(call.args[0]) if call and call.args else None
        ref = bool(call) and (kind == "ForeignKey" or any("ForeignKey" in (dotted(getattr(a, "func", None)) or "") for a in call.args) or keyword(call, "foreign_key") is not None)
        primary = bool(call) and any(k.arg == "primary_key" and isinstance(k.value, ast.Constant) and k.value.value is True for k in call.keywords)
        of = self.referred(call) if ref else None
        return dict({"name": column or name, "type": self.column_type(call, kind, b, django), "key": "primary" if primary else "foreign" if ref else None}, **({"of": of} if of else {}))

    def referred(self, call):
        """the table or class a foreign key names: ForeignKey("users.id"), ForeignKey(User.id), models.ForeignKey(Post)"""
        given = keyword(call, "foreign_key")
        if given is None:
            keys = [call] + [a for a in call.args if isinstance(a, ast.Call)]
            key = next((k for k in keys if (dotted(k.func) or "").endswith("ForeignKey") and (k.args or keyword(k, "to") is not None)), None)
            given = (key.args[0] if key.args else keyword(key, "to")) if key is not None else None
        text = text_of(given)
        if text:
            # "users.id" names a column, "shop.Order" a class of another Django app
            parts = text.split(".")
            return parts[-1] if parts[-1][:1].isupper() else parts[-2] if len(parts) > 1 else text
        name = dotted(given) if given is not None else None
        return name.split(".")[0] if name and name != "self" else None

    def column_type(self, call, kind, b, django):
        if django:
            return kind
        for a in call.args if call else []:
            name = (dotted(a.func if isinstance(a, ast.Call) else a) or "").split(".")[-1]
            if name in COMMON_TYPES:
                return source(a)
        return source(b.annotation) if isinstance(b, ast.AnnAssign) else None

    def read_table_call(self, n):
        fields = []
        for a in n.args[2:]:
            if not (isinstance(a, ast.Call) and (dotted(a.func) or "").split(".")[-1] == "Column" and a.args and text_of(a.args[0])):
                continue
            foreign = [x for x in a.args[1:] if isinstance(x, ast.Call) and "ForeignKey" in (dotted(x.func) or "")]
            kind = next((x for x in a.args[1:] if x not in foreign), None)
            primary = any(k.arg == "primary_key" and isinstance(k.value, ast.Constant) and k.value.value is True for k in a.keywords)
            fields.append({"name": text_of(a.args[0]), "type": source(kind) if kind is not None else None, "key": "primary" if primary else "foreign" if foreign else None})
        owner = self.parent.get(n)
        target = owner.targets[0] if isinstance(owner, ast.Assign) else owner.target if isinstance(owner, ast.AnnAssign) else None
        self.facts["tables"].append({"name": text_of(n.args[0]), "variable": dotted(target) if target is not None else None, "fields": fields, "line": n.lineno})

    def read_table_use(self, n, name, last):
        ops = {"select": "read", "select_from": "read", "join": "read", "query": "read", "insert": "write", "update": "write", "delete": "write"}
        owner = n.func.value if isinstance(n.func, ast.Attribute) else None
        used, op = [], ops.get(last)
        if op and n.args:
            used = n.args
        elif op == "write" or last == "select":
            used = [owner]
        elif last in ("add", "merge") and n.args and isinstance(n.args[0], ast.Call):
            used, op = [n.args[0].func], "write"
        for target in filter(None, map(dotted, filter(None, used))):
            self.facts["tableUses"].append({"variable": target, "op": op, "line": n.lineno})

    # calls

    def read_call(self, n):
        name = self.full(n.func) or ""
        last = name.split(".")[-1]
        f = self.lower(n.func)
        if f["k"] in ("name", "get"):
            self.calls.append({"f": f, "a": [self.lower(a) for a in n.args], "kw": {k.arg: self.lower(k.value) for k in n.keywords if k.arg}, **self.at(n)})
        found = self.setting_call(n)
        if found:
            self.read_setting_call(n, found)
        self.read_setting_option(n, last)
        if name in ("os.environ.setdefault", "os.environ.pop") and n.args and text_of(n.args[0]):
            self.facts["settingWrites"].append({"name": text_of(n.args[0]), "line": n.lineno})
        self.read_file_op(n, name, last)
        self.read_program(n, name)
        self.read_request(n, name, last)
        self.read_listen(n, name, last)
        self.read_database(n, name, last)
        if last == "Table" and len(n.args) >= 2 and text_of(n.args[0]):
            self.read_table_call(n)
        self.read_table_use(n, name, last)
        if AI_CALL.search(name):
            model = keyword(n, "model")
            self.add("aiCalls", n, callee=name, model=self.lower(model) if model is not None else None)
        if last in MODEL_LOADERS and text_of(keyword(n, "repo_type")) in (None, "model"):
            model = n.args[0] if n.args else keyword(n, "model_name") or keyword(n, "model_name_or_path") or keyword(n, "pretrained_model_name_or_path") or keyword(n, "repo_id")
            if model is not None:
                self.add("loadedModels", n, model=self.lower(model))
        self.read_risk(n, name)
        if name in ("webbrowser.open", "webbrowser.open_new", "webbrowser.open_new_tab") and n.args:
            self.add("opens", n, url=self.lower(n.args[0]))

    def read_setting_option(self, n, last):
        """typer.Option("x", envvar="NAME"), @click.option("--x", envvar="NAME", default="x")"""
        if last.lower() not in ("option", "argument"):
            return
        given = keyword(n, "envvar")
        names = [text_of(a) for a in given.elts] if isinstance(given, (ast.List, ast.Tuple)) else [text_of(given)]
        names = [x for x in names if x]
        if not names:
            return
        default = keyword(n, "default") or (n.args[0] if last == "Option" and n.args else None)
        if isinstance(default, ast.Constant) and default.value is Ellipsis:
            default = None
        self.add("settings", n, name=names[0], aliases=names[1:], how="read", missing=None if default is None else self.lower(default), missingText=source(default) if default is not None and is_plain(default) else None)

    def file(self, n, op, place, moved=False, only_if=None):
        if place is not None:
            self.add("files", n, op=op, place=self.lower(place), **({"moved": True} if moved else {}), **({"onlyIf": self.lower(only_if)} if only_if is not None else {}))

    def read_fetch(self, n, name):
        """a call that fetches files from the internet and saves them in the named place"""
        for which in FETCHES_INTO.get(name, ()):
            place = (n.args[which] if len(n.args) > which else None) if isinstance(which, int) else keyword(n, which)
            if place is None or (isinstance(place, ast.Constant) and place.value is None):
                continue
            into = self.lower(place)
            self.add("files", n, op="write", place={"k": "path", "of": [into, {"k": "lit", "v": "*"}]} if name in FETCHES_FOLDER else into, fetched=True)
            return

    def read_file_op(self, n, name, last):
        self.read_fetch(n, name)
        a = n.args
        method = n.func.attr if isinstance(n.func, ast.Attribute) else None
        owner = n.func.value if method else None
        if name in ("open", "gzip.open", "codecs.open", "io.open") and a:
            self.file(n, self.mode_op(a[1] if len(a) > 1 else keyword(n, "mode")), a[0])
        elif name in READS_FIRST_ARGUMENT and a:
            self.file(n, "read", a[0])
        elif name in SAVES_FIRST_ARGUMENT and a:
            self.file(n, "write", a[0])
        elif name in SAVES_SECOND_ARGUMENT and len(a) > 1:
            self.file(n, "write", a[1])
        elif name in DELETES and a:
            self.file(n, "delete", a[0])
        elif name in ("shutil.copy", "shutil.copy2", "shutil.copyfile", "shutil.copytree") and len(a) > 1:
            self.file(n, "read", a[0])
            self.file(n, "write", a[1])
        elif name in ("shutil.move", "os.rename", "os.replace") and len(a) > 1:
            self.file(n, "write", a[1], moved=True)
        elif method in ("write_text", "write_bytes"):
            self.file(n, "write", owner)
        elif method in ("read_text", "read_bytes"):
            self.file(n, "read", owner)
        elif method == "unlink":
            self.file(n, "delete", owner)
        elif method in ("rename", "replace") and len(a) == 1:
            self.file(n, "write", a[0], moved=True, only_if=owner)
        elif method in PANDAS_READ and a and name.split(".")[0] in ("pandas", "polars"):
            self.file(n, "read", a[0])
        elif method in WRITES_FIRST_ARGUMENT and a:
            self.file(n, "write", a[0])
        elif method == "open" and name.split(".")[0] not in self.imports_outside():
            mode = a[0] if a else keyword(n, "mode")
            if mode is None or (text_of(mode) is not None and FILE_MODE.match(text_of(mode))):
                # without a mode it can be any `open`; with "w" or "rb" it is a file
                self.file(n, self.mode_op(mode), owner, only_if=owner if mode is None else None)

    def imports_outside(self):
        return {i["from"].split(".")[0] for i in self.imports.values() if not i["level"]}

    @staticmethod
    def mode_op(mode):
        return "write" if mode is not None and any(c in (text_of(mode) or "") for c in "wax+") else "read"

    def read_program(self, n, name):
        if name not in STARTS_PROGRAM or not n.args:
            return
        first = n.args[0]
        shell = name in WHOLE_LINE_PROGRAM or any(k.arg == "shell" and isinstance(k.value, ast.Constant) and k.value.value is True for k in n.keywords)
        self.add("programs", n, program=self.lower(first), shell=shell)

    def read_request(self, n, name, last):
        library = name.rpartition(".")[0]
        if library not in HTTP_LIBRARIES or last not in HTTP_VERBS | HTTP_CLIENTS:
            library = self.clients.get((dotted(n.func.value) or "")) if isinstance(n.func, ast.Attribute) and last in HTTP_VERBS else None
        if not library:
            return
        named = keyword(n, "url") or keyword(n, "base_url")
        url = named if named is not None else n.args[1] if last in ("request", "stream") and len(n.args) > 1 else n.args[0] if n.args else None
        limited = library not in WAITS_FOREVER or any(k.arg in ("timeout", None) for k in n.keywords)
        self.add("requests", n, url=self.lower(url) if url is not None else UNKNOWN, timeLimit=limited, sends=last in HTTP_VERBS)

    def read_listen(self, n, name, last):
        host, port = keyword(n, "host"), keyword(n, "port")
        by, app = None, n.args[0] if n.args else keyword(n, "app")
        if name in ("uvicorn.run", "uvicorn.Config"):
            by = "uvicorn"
        elif last == "run" and any(i["from"] == "flask" for i in self.imports.values()) and isinstance(n.func, ast.Attribute):
            by, app = "flask", None
        elif name in ("aiohttp.web.run_app",):
            by = "aiohttp"
        elif last in ("HTTPServer", "ThreadingHTTPServer", "TCPServer") and n.args and isinstance(n.args[0], ast.Tuple) and len(n.args[0].elts) == 2:
            by, app, (host, port) = "python-http", None, n.args[0].elts
        if by:
            self.add("listens", n, app=self.lower(app) if app is not None else None, host=self.lower(host) if host is not None else None, port=self.lower(port) if port is not None else None, by=by)

    def read_database(self, n, name, last):
        engine = {"sqlite3.connect": "SQLite", "aiosqlite.connect": "SQLite", "duckdb.connect": "DuckDB"}.get(name)
        place = n.args[0] if n.args else keyword(n, "database") or keyword(n, "url")
        if not engine and last in ("create_engine", "create_async_engine", "from_url", "MongoClient", "AsyncIOMotorClient"):
            engine = ""
        if engine is not None and place is not None:
            self.add("databases", n, engine=engine, place=self.lower(place))

    def read_risk(self, n, name):
        if name in ("eval", "exec"):
            self.facts["risks"].append({"kind": "run-text", "line": n.lineno})
        if name == "ssl._create_unverified_context" or any(k.arg == "verify" and isinstance(k.value, ast.Constant) and k.value.value is False for k in n.keywords):
            self.facts["risks"].append({"kind": "no-certificate-check", "line": n.lineno})

    # text

    def read_prompt(self, n):
        target = n.targets[0] if isinstance(n, ast.Assign) else n.target
        if not isinstance(target, ast.Name) or not PROMPT_NAME.search(target.id) or n.value is None:
            return
        chars = sum(len(c.value) for c in ast.walk(n.value) if isinstance(c, ast.Constant) and isinstance(c.value, str))
        if chars >= PROMPT_MIN_CHARS:
            self.facts["prompts"].append({"name": target.id, "line": n.lineno})

    def read_pieces(self, n):
        """a text with blanks: f"https://data.sec.gov/{cik}" """
        for piece, following in zip(n.values, n.values[1:] + [None]):
            if isinstance(piece, ast.Constant):
                self.read_addresses(piece.value, n.lineno, following is not None, piece is n.values[0])
        whole = "".join(v.value if isinstance(v, ast.Constant) else "?" for v in n.values)
        self.read_sql(whole, n)

    def read_string(self, n):
        if isinstance(self.parent.get(n), ast.JoinedStr):
            return
        self.read_addresses(n.value, n.lineno, False, True)
        if MODEL_NAME.match(n.value):
            self.facts["modelNames"].append({"name": n.value, "line": n.lineno})
        self.read_sql(n.value, n)

    def read_addresses(self, text, line, more_follows, first):
        for m in WEB_ADDRESS.finditer(text):
            self.facts["addresses"].append({
                "url": m.group(0)[:200], "host": m.group(2).lower(), "line": line + text.count("\n", 0, m.start()),
                "whole": first and not text[:m.start()].strip(), "blank": (more_follows and m.end() == len(text)) or bool(re.search(r"\{[^}]*\}", m.group(0))),
            })

    def read_sql(self, text, n):
        if not SQL.match(text):
            return
        owner = self.parent.get(n)
        run = isinstance(owner, ast.Call) and n in owner.args and (dotted(owner.func) or "").split(".")[-1] in RUNS_SQL
        self.facts["sql"].append({"text": text, "line": n.lineno, "run": run})


def parse(chunks):
    """the whole file, or for a notebook every cell that can be parsed, with lines kept where they are"""
    try:
        return ast.parse("\n".join(chunks)), None
    except (SyntaxError, ValueError, RecursionError) as e:
        if len(chunks) == 1:
            return None, str(e)
    kept = []
    for chunk in chunks:
        try:
            ast.parse(chunk)
            kept.append(chunk)
        except (SyntaxError, ValueError, RecursionError):
            kept.append("\n" * chunk.count("\n"))
    try:
        return ast.parse("\n".join(kept)), None
    except (SyntaxError, ValueError, RecursionError) as e:
        return None, str(e)


def read_item(item):
    tree, error = parse(item["chunks"])
    if tree is None:
        return {"path": item["path"], "error": error}
    try:
        return Module(item["path"], tree).read()
    except Exception as e:  # one unusual file must not cost the facts of all the others
        return {"path": item["path"], "error": type(e).__name__}


if __name__ == "__main__":
    items = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    sys.stdout.buffer.write(json.dumps([read_item(i) for i in items], ensure_ascii=True).encode("ascii"))

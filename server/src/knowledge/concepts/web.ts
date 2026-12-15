/**
 * Curated concept cards: web platform and frontend (BRD FR-10 depth hierarchy, FR-11 concept cards).
 *
 * Everything here is GENERAL KNOWLEDGE (source: 'curated'), never a claim about an analysed project.
 * Project-specific roles are attached separately as ConceptInstances with evidence.
 *
 * Authoring conventions (shared by web/backend/database/devops/security/testing.ts):
 * - depths[0] intuition with an everyday analogy, no jargon; depths[1] typical role + how to spot it in code;
 *   depths[2] practical API/config with a short "Illustrative example:"; depths[3] mechanism;
 *   depths[4] foundations/prerequisite theory; depths[5] expert trade-offs and when not to use it.
 * - Markdown lives in template literals: backticks are escaped (\`), and `${` is never used inside content.
 * - prerequisites/related/alternatives use only canonical ids from PLAN.md section 4; prerequisites
 *   always point to more foundational concepts so the prerequisite graph stays acyclic.
 */
import type { Concept } from '@codeatlas/shared';

export const webConcepts: Concept[] = [
  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:http',
    name: 'HTTP',
    aliases: ['HTTP/1.1', 'HTTP/2', 'HTTP/3', 'HTTPS', 'Hypertext Transfer Protocol', 'request/response'],
    category: 'web',
    summary: 'The request/response protocol that browsers, apps and services use to exchange resources over a network.',
    depths: {
      0: `HTTP is the etiquette for ordering at a counter. You (the browser or app) hand over an order slip saying what you want, and the kitchen (the server) hands back a tray plus a note saying whether the order worked. Every web page, image and most app data travels this way: one request, one response. Each slip stands on its own, so the kitchen does not automatically remember your previous order.`,
      1: `HTTP is usually the boundary between a frontend and its backend, and between services. You can recognise it by:

- **Server routes**: \`app.get('/tasks', ...)\`, \`router.post(...)\`, \`@app.post("/items")\`, files under \`routes/\`, \`api/\`, \`controllers/\`, \`handlers/\`.
- **Client calls**: \`fetch(...)\`, \`axios.get(...)\`, \`requests.post(...)\`, \`httpx\`, generated clients from \`openapi.yaml\`.
- **Status handling**: \`res.status(404)\`, \`raise HTTPException(status_code=404)\`, checks of \`response.ok\`.
- **Startup**: \`listen(3000)\`, \`uvicorn main:app\`.

Treat every HTTP call as a process boundary: data crossing it is serialized, may be slow, and can fail independently of the caller.`,
      2: `A request has a **method** (GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS), a **target** (path plus query string), **headers** (\`Content-Type\`, \`Accept\`, \`Authorization\`, \`Cache-Control\`) and an optional **body**. A response has a **status code**, headers and a body. Status classes: 1xx informational, 2xx success, 3xx redirection, 4xx client error, 5xx server error.

Illustrative example:

\`\`\`ts
// Server using Node's built-in http module
import { createServer } from 'node:http';

createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  res.writeHead(404).end();
}).listen(3000);

// Client
const res = await fetch('http://localhost:3000/health');
console.log(res.status, await res.json()); // 200 { ok: true }
\`\`\`

On the wire (HTTP/1.1) the request is plain text:

\`\`\`http
GET /health HTTP/1.1
Host: localhost:3000
Accept: application/json
\`\`\``,
      3: `The client resolves the host name with DNS, opens a TCP connection (plus a TLS handshake for \`https\`) and writes the request.

- **HTTP/1.1** messages are text: a request line, header lines, a blank line, then a body whose length is given by \`Content-Length\` or by \`Transfer-Encoding: chunked\`. Connections are persistent by default, but each connection carries one request/response exchange at a time, so browsers open several connections per origin.
- **HTTP/2** keeps the same semantics but encodes messages as binary frames on numbered streams, multiplexed over one connection, with HPACK header compression.
- **HTTP/3** maps the same semantics onto QUIC over UDP. A lost packet stalls only the stream it belongs to, instead of every stream sharing a TCP connection (TCP head-of-line blocking).

The server parses the request, routes on method and path, then writes the status line and headers before streaming the body. Intermediaries (proxies, CDNs, load balancers) can read and act on the same standard metadata.`,
      4: `HTTP is an application-layer protocol on top of a transport:

- **TCP** gives a reliable, ordered byte stream (three-way handshake, retransmission, flow and congestion control).
- **TLS** adds confidentiality, integrity and server authentication through certificates.
- **HTTP semantics** (RFC 9110) define method properties. *Safe* methods (GET, HEAD, OPTIONS, TRACE) should not change server state. *Idempotent* methods (the safe ones plus PUT and DELETE) have the same effect whether sent once or many times, which is what makes automatic retries safe.
- **Statelessness**: each request carries everything needed to interpret it. Sessions are layered on top using cookies, tokens or server-side stores.

Prerequisite ideas: the client-server model, sockets, URLs and host names.`,
      5: `- **Retries**: retrying a non-idempotent POST after a timeout can duplicate side effects (double orders). Use idempotency keys or make the operation idempotent.
- **Timeouts at every hop** must be ordered so outer layers wait longest; otherwise a proxy returns 504 while the backend keeps working on an abandoned request.
- **Connection reuse**: if the server closes idle keep-alive connections before the client does, new requests race with the close and fail intermittently (ECONNRESET). Set the client idle timeout below the server's.
- **HTTP/2 vs HTTP/3**: multiplexing removes per-request connection cost, but one TCP loss stalls all streams; HTTP/3 helps on lossy networks but UDP may be blocked by middleboxes and costs more CPU in user space.
- **Request smuggling** arises when a front proxy and a backend disagree about where a message ends (\`Content-Length\` vs \`Transfer-Encoding\`). Normalise or reject ambiguous messages at the edge.
- **Large payloads**: stream instead of buffering, and enforce body size limits.
- **When not to use plain request/response**: frequent bidirectional messages (WebSockets), server push of events (Server-Sent Events), or decoupled background work (message queues).`,
    },
    prerequisites: ['concept:client-server-model'],
    related: ['concept:rest-api', 'concept:fetch-and-ajax', 'concept:cors', 'concept:json', 'concept:caching', 'concept:retries-and-backoff'],
    alternatives: ['concept:message-brokers'],
    misconceptions: [
      'A 200 OK always means the operation succeeded: some APIs return 200 with an error body, and the browser fetch API does not throw on 404 or 500.',
      'HTTPS hides which site you visit: the host name is usually still visible through DNS lookups and the TLS Server Name Indication field.',
      'Because HTTP is stateless, applications cannot have logins or sessions: state is layered on top with cookies, tokens and server-side stores.',
      'PUT and PATCH are interchangeable: PUT replaces the target representation and is idempotent; PATCH applies a partial change and is not necessarily idempotent.',
      'GET requests cannot have side effects: they should not, but nothing enforces it, and prefetchers or crawlers may trigger unsafe GET endpoints.',
    ],
    tradeoffs: [
      'Text-based HTTP/1.1 is easy to read and debug; binary HTTP/2 and HTTP/3 are more efficient but need tooling to inspect.',
      'Statelessness makes horizontal scaling simple but pushes state into tokens, cookies or shared stores.',
      'Synchronous request/response is easy to reason about but couples the caller\'s latency and availability to the callee.',
      'Many small requests are flexible but pay per-request overhead; batching reduces overhead but complicates caching and error handling.',
    ],
    failureModes: [
      'Missing client timeouts let requests hang and exhaust connection pools.',
      'Automatic retries of non-idempotent requests duplicate orders, payments or emails.',
      'Mismatched keep-alive timeouts between client and server cause intermittent connection resets.',
      'Disagreement between proxy and backend about message length enables request smuggling.',
    ],
    references: [
      { title: 'RFC 9110: HTTP Semantics', url: 'https://www.rfc-editor.org/rfc/rfc9110', kind: 'official' },
      { title: 'MDN: HTTP', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:http:1',
        prompt: 'A browser call `await fetch("/api/tasks/99")` receives a 404 response. What happens to the promise returned by fetch?',
        options: [
          'It rejects with an error describing the 404',
          'It resolves with a Response whose `ok` property is false and `status` is 404',
          'It resolves with `null`',
          'The browser retries automatically until it gets a 200',
        ],
        answerIndex: 1,
        explanation: 'fetch only rejects on network-level failures (or abort/CORS). An HTTP error status is still a successful exchange at the protocol level, so code must check `response.ok` or `response.status` itself.',
        depth: 2,
      },
      {
        id: 'check:http:2',
        prompt: 'Which HTTP method is idempotent but NOT safe?',
        options: ['GET', 'POST', 'PATCH', 'PUT'],
        answerIndex: 3,
        explanation: 'PUT changes state (so it is not safe) but repeating the same PUT leaves the resource in the same state (idempotent). GET is both safe and idempotent; POST is neither; PATCH is not guaranteed to be idempotent.',
        depth: 4,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:rest-api',
    name: 'REST API',
    aliases: ['REST', 'RESTful API', 'resource-oriented API', 'HTTP JSON API', 'CRUD endpoints'],
    category: 'web',
    summary: 'An API style that exposes resources at URLs and manipulates them with standard HTTP methods and status codes.',
    depths: {
      0: `A REST API is like a well-organised library catalogue that every visitor uses with the same few actions: look up a book, add a book, replace a record, remove a record. Each thing (a task, a user, an order) has its own address, and the same small set of verbs works on every address. Because the rules are uniform, many different programs can use the service without special instructions for each item.`,
      1: `A REST API is typically the contract between a frontend (or other services) and a backend. Recognise it by:

- **Resource-shaped routes**: \`GET /tasks\`, \`GET /tasks/:id\`, \`POST /tasks\`, \`PATCH /tasks/:id\`, \`DELETE /tasks/:id\` (plural nouns, ids in the path).
- **Framework route declarations**: \`router.get(...)\` in Express, \`@app.get("/items/{item_id}")\` in FastAPI, \`@app.route(...)\` in Flask, viewsets in Django REST Framework.
- **Meaningful status codes**: 201 Created, 204 No Content, 400/422 validation errors, 404 Not Found, 409 Conflict.
- **Specs and clients**: \`openapi.yaml\`/\`swagger.json\`, and an \`api.ts\` or \`client.py\` module wrapping the calls.`,
      2: `Conventions that make an API predictable:

- Nouns for resources, HTTP methods for actions; query strings for filtering, sorting and pagination (\`?status=open&limit=20&cursor=...\`).
- \`201 Created\` with a \`Location\` header after creation; \`204 No Content\` for successful deletes.
- One consistent error body, for example RFC 9457 problem details (\`application/problem+json\`).
- Versioning by path (\`/v1/\`) or header when breaking changes are unavoidable.

Illustrative example:

\`\`\`ts
import express from 'express';
import { randomUUID } from 'node:crypto';

const app = express();
app.use(express.json());
const tasks = new Map<string, { id: string; title: string; done: boolean }>();

app.get('/tasks/:id', (req, res) => {
  const task = tasks.get(req.params.id);
  if (!task) { res.status(404).json({ error: 'task not found' }); return; }
  res.json(task);
});

app.post('/tasks', (req, res) => {
  const task = { id: randomUUID(), title: String(req.body?.title ?? ''), done: false };
  tasks.set(task.id, task);
  res.status(201).location('/tasks/' + task.id).json(task);
});
\`\`\``,
      3: `REST is an architectural style, not a protocol, so its "mechanism" is how HTTP realises its constraints:

- A request **identifies a resource** by URI and asks for a **representation** (JSON, HTML) through content negotiation (\`Accept\`).
- Responses are **self-descriptive**: status, \`Content-Type\`, \`ETag\`, \`Cache-Control\`. Because of this, intermediaries (caches, gateways, load balancers) can act on messages without knowing the application: a cache can store a GET response; a gateway can route by path.
- **Conditional requests** provide caching and optimistic concurrency: \`If-None-Match\` with an \`ETag\` can return \`304 Not Modified\`; \`If-Match\` on a write returns \`412 Precondition Failed\` if someone else changed the resource first.
- **Hypermedia** (links in responses) lets clients discover the next valid actions instead of hard-coding URLs. This is the constraint most "REST" APIs skip.`,
      4: `Roy Fielding defined REST in his 2000 doctoral dissertation as a set of constraints, each buying a system property:

- **Client-server** (separation of concerns), **stateless** interactions (visibility, scalability), **cacheable** responses (efficiency), **layered system** (intermediaries), optional **code-on-demand**.
- **Uniform interface**: identification of resources, manipulation through representations, self-descriptive messages, and hypermedia as the engine of application state (HATEOAS).

Underlying ideas: HTTP method semantics (safety and idempotency), URIs as identifiers, media types. The informal Richardson Maturity Model describes how far an API goes, from a single RPC endpoint (level 0) to hypermedia controls (level 3).`,
      5: `- **Chattiness**: fine-grained resources can force many round trips to render one screen. Mitigate with compound responses (\`?include=\`), backend-for-frontend endpoints, or a query language such as GraphQL.
- **RPC alternatives**: for internal service-to-service calls, schema-first RPC (e.g. gRPC) gives typed contracts and streaming; REST shines for public, cacheable, loosely coupled APIs.
- **Long-running work**: return \`202 Accepted\` and a status resource instead of holding a connection open.
- **Concurrency**: plain PUT/PATCH is last-write-wins; use \`ETag\` + \`If-Match\` to detect lost updates.
- **Pagination**: offset pagination skips or duplicates items when data changes and gets slower at depth; cursor (keyset) pagination is stable.
- **Non-CRUD actions** ("approve", "retry") fit awkwardly; model them as sub-resources or state transitions rather than overloading PUT.
- **Versioning**: additive changes plus tolerant readers avoid most breaking versions; breaking changes need a version and a deprecation period.`,
    },
    prerequisites: ['concept:http', 'concept:json'],
    related: ['concept:express-framework', 'concept:python-web-frameworks', 'concept:input-validation', 'concept:fetch-and-ajax', 'concept:authentication', 'concept:caching'],
    alternatives: ['concept:event-driven-architecture', 'concept:message-brokers'],
    misconceptions: [
      'Any HTTP API that returns JSON is RESTful: REST is a set of architectural constraints, and many JSON APIs are really RPC over HTTP.',
      'REST requires JSON: the representation format is negotiable (JSON, HTML, XML, CSV, images).',
      'Stateless means the server stores no data: it means the server needs no per-client session context to interpret a request; resource state in a database is normal.',
      'Using POST for every operation is fine as long as URLs are nouns: caches, retries and tooling rely on the meaning of each method.',
    ],
    tradeoffs: [
      'A uniform interface makes APIs predictable and cacheable, but can need several round trips where a purpose-built RPC call needs one.',
      'Public, loosely coupled clients benefit from REST conventions; tightly coupled internal services may prefer typed RPC contracts.',
      'Strict versioning protects clients but multiplies code paths; additive evolution is cheaper but requires tolerant clients.',
    ],
    failureModes: [
      'N+1 request waterfalls from the client when a screen needs many related resources.',
      'Offset pagination drifting (skipped or duplicated rows) while data is inserted or deleted.',
      'Lost updates when two clients edit the same resource without conditional requests.',
      'Inconsistent error formats that force every client to special-case endpoints.',
      'Breaking changes shipped without a version, silently breaking older clients.',
    ],
    references: [
      { title: 'Fielding dissertation, Chapter 5: Representational State Transfer', url: 'https://ics.uci.edu/~fielding/pubs/dissertation/rest_arch_style.htm', kind: 'reference' },
      { title: 'MDN Glossary: REST', url: 'https://developer.mozilla.org/en-US/docs/Glossary/REST', kind: 'reference' },
      { title: 'RFC 9457: Problem Details for HTTP APIs', url: 'https://www.rfc-editor.org/rfc/rfc9457', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:rest-api:1',
        prompt: 'Which endpoint design best follows REST conventions for marking task 42 as complete?',
        options: [
          '`GET /completeTask?id=42`',
          '`POST /api` with body `{"action": "complete", "id": 42}`',
          '`PATCH /tasks/42` with body `{"done": true}`',
          '`DELETE /tasks/42/incomplete`',
        ],
        answerIndex: 2,
        explanation: 'PATCH on the task resource expresses a partial update of that resource. GET must be safe (crawlers and prefetchers may call it), a single POST endpoint hides resources behind RPC, and DELETE of an invented sub-resource misuses method semantics.',
        depth: 1,
      },
      {
        id: 'check:rest-api:2',
        prompt: 'Clients page through a list sorted by creation time using `?offset=40&limit=20` while new items are being inserted at the top. What goes wrong, and what fixes it?',
        options: [
          'Nothing goes wrong; offset pagination is stable by definition',
          'Items can be skipped or shown twice; cursor (keyset) pagination using the last seen sort key fixes it',
          'The server crashes; a cache in front of the API fixes it',
          'Only the first page is affected; a larger limit fixes it',
        ],
        answerIndex: 1,
        explanation: 'Offsets count rows at query time, so inserts shift every later page. A cursor such as "created_at < last seen value" anchors each page to data, not positions, and also avoids scanning skipped rows.',
        depth: 5,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:json',
    name: 'JSON',
    aliases: ['JavaScript Object Notation', 'application/json', 'JSON.parse', 'JSON.stringify', 'json.loads'],
    category: 'web',
    summary: 'A minimal text format for structured data (objects, arrays, strings, numbers, booleans, null) used across languages.',
    depths: {
      0: `JSON is an agreed way of writing data down as plain text so different programs can share it, like a standard form that everyone knows how to fill in and read. It has lists, labelled fields, text, numbers, true/false and an "empty" value. A Python program can write it and a JavaScript program can read it.`,
      1: `JSON is the default format for web API bodies, configuration (\`package.json\`, \`tsconfig.json\`), fixtures, structured logs and LLM structured outputs. Recognise it by \`JSON.parse\`/\`JSON.stringify\`, \`res.json()\`, \`express.json()\`, \`json.loads\`/\`json.dumps\`, \`Content-Type: application/json\` and \`.json\` files.

Where JSON enters a program is a **trust boundary**: parsed data has whatever shape the sender chose, not the shape your types claim, so it should be validated there.`,
      2: `Six value kinds: object \`{"k": v}\`, array \`[v, ...]\`, string (double quotes only), number, \`true\`/\`false\`, \`null\`. No comments, no trailing commas, no dates, no \`undefined\`, no NaN/Infinity.

Illustrative example:

\`\`\`ts
const text = '{"id": 7, "title": "Write docs", "tags": ["docs"], "due": null}';
const task = JSON.parse(text);              // type is any: nothing has been validated

JSON.stringify({ when: new Date(0) });      // '{"when":"1970-01-01T00:00:00.000Z"}' (Date.toJSON)
JSON.stringify({ a: undefined, f() {} });   // '{}' (undefined and functions are dropped)
JSON.stringify([undefined]);                // '[null]' (inside arrays they become null)
JSON.stringify(task, null, 2);              // pretty-printed with 2-space indentation
\`\`\`

In Python: \`json.loads(text)\` and \`json.dumps(obj, indent=2)\`. Dates are conventionally sent as ISO 8601 strings.`,
      3: `A JSON parser is a small recursive-descent parser over a tiny grammar: a tokenizer recognises strings (with backslash escapes and Unicode escapes), numbers, the literals \`true\`/\`false\`/\`null\` and punctuation; nested objects and arrays recurse, so very deep nesting can exhaust the stack in some parsers.

Language mappings matter:

- **JavaScript** turns every number into an IEEE-754 double, so integers above \`Number.MAX_SAFE_INTEGER\` (2^53 - 1) silently lose precision. Object key order is preserved for string keys, except integer-like keys, which are enumerated first in ascending order.
- **Duplicate keys**: \`JSON.parse\` keeps the last one; other parsers keep the first or reject the document. Such parser differences have caused real security bugs.
- **Python** maps objects to \`dict\`, arrays to \`list\`, numbers to \`int\` or \`float\`. By default \`json.dumps\` writes \`NaN\`/\`Infinity\` tokens, which are not valid JSON, unless \`allow_nan=False\`.

\`JSON.stringify\` walks the value, calling \`toJSON()\` where present (Dates), and throws on cycles and on \`BigInt\`.`,
      4: `- **Grammar**: JSON is specified by RFC 8259 (and ECMA-404) as a small context-free grammar. Text exchanged between systems must be UTF-8 encoded.
- **Data model**: JSON values form a tree; there are no references, so shared or cyclic object graphs cannot be represented directly.
- **Serialization** (object graph to bytes) and **deserialization** (bytes to values) are distinct steps, and only the latter is a trust boundary.
- **Schemas**: JSON itself is schema-less; JSON Schema, Zod or Pydantic describe and check the expected shape.

Prerequisite ideas: maps/dictionaries, arrays and trees (data structures), and character encodings (Unicode, UTF-8).`,
      5: `- **Size and speed**: JSON is verbose and slower to parse than binary formats (Protocol Buffers, MessagePack, CBOR), but it is human-readable and universally supported. Binary data must be base64-encoded, inflating it by about a third.
- **Precision**: send 64-bit ids and money as strings or integer minor units (cents); never rely on floating-point decimals for currency.
- **Streaming**: \`JSON.parse\` needs the whole document in memory. For large or continuous data use JSON Lines/NDJSON (one value per line) or a streaming parser. Truncated documents (e.g. an interrupted stream of model output) fail to parse at all.
- **Security**: merging parsed objects into other objects can enable prototype pollution when keys such as \`__proto__\` are copied naively; parser differentials (duplicate keys, number handling) can let two components see different data.
- **Evolution**: add optional fields rather than renaming; readers should ignore unknown fields unless strictness is a deliberate choice.
- **When not to use it**: high-volume internal RPC, binary payloads, or human-edited configuration that needs comments (YAML, TOML or JSONC fit better).`,
    },
    prerequisites: ['concept:data-structures'],
    related: ['concept:rest-api', 'concept:input-validation', 'concept:structured-outputs', 'concept:fetch-and-ajax', 'concept:configuration-and-environment'],
    alternatives: [],
    misconceptions: [
      'JSON is the same as JavaScript object literal syntax: JSON requires double-quoted keys and strings and forbids comments, trailing commas, undefined and functions.',
      'JSON.parse checks the data against my TypeScript type: it returns an unchecked value; TypeScript types are erased at runtime.',
      'JSON numbers can hold any integer exactly: JavaScript parses them as doubles, so integers above 2^53 - 1 lose precision.',
      'JSON has a date type: dates must be encoded as strings (conventionally ISO 8601) or numbers and parsed back explicitly.',
    ],
    tradeoffs: [
      'Human-readable and universal versus larger and slower than binary encodings.',
      'Schema-less flexibility versus the need for explicit validation at every boundary.',
      'Whole-document parsing is simple but needs memory proportional to the input; streaming formats scale but complicate code.',
    ],
    failureModes: [
      'Large numeric ids silently rounded in browsers, causing lookups of the wrong record.',
      'JSON.stringify throwing on circular references or BigInt values at runtime.',
      'Prototype pollution through naive deep merges of attacker-controlled JSON.',
      'Partial or truncated JSON (interrupted streams, LLM output) failing to parse.',
      'NaN or Infinity emitted by one library and rejected by a strict parser elsewhere.',
    ],
    references: [
      { title: 'RFC 8259: The JSON Data Interchange Format', url: 'https://www.rfc-editor.org/rfc/rfc8259', kind: 'official' },
      { title: 'json.org', url: 'https://www.json.org/json-en.html', kind: 'official' },
      { title: 'MDN: JSON', url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:json:1',
        prompt: 'What does `JSON.stringify({ a: undefined, b: null })` return in JavaScript?',
        options: ['`{"a":undefined,"b":null}`', '`{"a":null,"b":null}`', 'It throws a TypeError', '`{"b":null}`'],
        answerIndex: 3,
        explanation: 'undefined is not a JSON value, so object properties holding undefined are omitted, while null is a real JSON value and is kept. (Inside arrays, undefined becomes null instead of disappearing.)',
        depth: 2,
      },
      {
        id: 'check:json:2',
        prompt: 'A backend sends the 64-bit id 9007199254740993 as a JSON number to a browser. What does `JSON.parse` produce?',
        options: [
          'Exactly 9007199254740993',
          'A BigInt, automatically',
          '9007199254740992: the value is silently rounded to the nearest double',
          'It throws a RangeError',
        ],
        answerIndex: 2,
        explanation: 'JavaScript numbers are IEEE-754 doubles with 53 bits of integer precision. Values beyond 2^53 - 1 are rounded without any error, which is why large ids are usually sent as strings.',
        depth: 3,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:dom-and-events',
    name: 'DOM and browser events',
    aliases: ['DOM', 'Document Object Model', 'event listeners', 'addEventListener', 'event bubbling', 'event delegation'],
    category: 'frontend',
    summary: 'The browser\'s live tree model of a page, which scripts read and change, plus the event system that notifies code of user and browser actions.',
    depths: {
      0: `The DOM is the browser's live model of a web page: a family tree of every heading, button and paragraph that code can inspect and change. Events are the page's doorbell: when someone clicks, types or scrolls, the browser rings, and any code that asked to be notified gets a chance to respond. Change the tree and the screen updates to match.`,
      1: `Any frontend code that reacts to users touches the DOM and events, either directly or through a framework:

- **Direct**: \`document.querySelector(...)\`, \`element.addEventListener('click', ...)\`, \`element.textContent = ...\`, \`classList.add(...)\`.
- **Framework-managed**: \`onClick={...}\` in React, \`@click\` in Vue; the framework attaches listeners and updates the DOM for you. Direct DOM access is then confined to refs (\`useRef\`) and effects.
- **Typical names**: handlers like \`handleSubmit\`, \`onChange\`; \`event.preventDefault()\` in form handlers; scripts under \`public/\`, \`static/\` or \`src/\`.`,
      2: `Common APIs: \`querySelector\`/\`querySelectorAll\`, \`createElement\`, \`append\`, \`remove\`, \`textContent\` (safe text) versus \`innerHTML\` (parses HTML, an XSS risk with untrusted data), \`classList\`, \`dataset\`, \`addEventListener(type, handler, { once, passive, capture, signal })\`, \`dispatchEvent(new CustomEvent(...))\`.

Illustrative example:

\`\`\`ts
// Event delegation: one listener on the list handles clicks on any current or future item
const list = document.querySelector<HTMLUListElement>('#tasks')!;
list.addEventListener('click', (event) => {
  const button = (event.target as Element).closest('button[data-id]');
  if (!button) return;
  button.closest('li')?.remove();
});

const form = document.querySelector('form')!;
form.addEventListener('submit', (e) => {
  e.preventDefault();                 // stop the browser's full-page form submission
  const data = new FormData(form);
  console.log(data.get('title'));
});
\`\`\``,
      3: `The browser parses HTML into a tree of Node objects. When an event fires, the browser computes the propagation path from \`window\` down to the target element and dispatches in three phases:

1. **Capture**: from \`window\` towards the target's parent, running listeners registered with \`capture: true\`.
2. **Target**: listeners on the target itself.
3. **Bubble**: from the target back up to \`window\`, for events that bubble (most UI events; \`focus\` and \`blur\` do not).

A listener may call \`stopPropagation()\` to end propagation, or \`preventDefault()\` to cancel the default action (if the event is cancelable). Listeners run one at a time on the main thread inside a task from the event loop; promise callbacks (microtasks) run when the JavaScript stack empties.

DOM changes only mark style and layout as dirty; the browser recomputes style, layout and paint at the next rendering opportunity. Reading layout properties (\`offsetHeight\`, \`getBoundingClientRect()\`) after a write forces that work to happen synchronously.`,
      4: `- **Trees**: parent/child/sibling relations, traversal and ancestor search (\`closest\`) are tree algorithms.
- **Observer pattern**: listeners subscribe to an event source and are notified later, decoupling the source from reactions.
- **Event loop**: a single thread runs tasks to completion, then microtasks, then possibly rendering; long tasks delay everything else.
- **Standards**: the WHATWG DOM Standard defines nodes and the dispatch algorithm; Web IDL bindings expose browser-internal objects to JavaScript.`,
      5: `- **Manual DOM updates** are fast for small targeted changes, but keeping UI consistent with application state by hand becomes error-prone as apps grow; declarative frameworks exist for this reason.
- **Layout thrashing**: interleaving DOM writes with layout reads in a loop forces repeated synchronous reflows. Batch reads, then writes, or schedule writes with \`requestAnimationFrame\`.
- **Delegation vs many listeners**: delegation saves memory and covers dynamic children, but needs care with non-bubbling events (use \`focusin\`/\`focusout\`) and with shadow DOM retargeting.
- **Passive listeners**: \`passive: true\` on scroll/touch handlers lets the browser scroll without waiting for JavaScript; \`preventDefault()\` inside them is ignored.
- **Responsiveness**: long-running handlers block input processing; split work, yield to the event loop, or move computation to a Web Worker.
- **Leaks**: listeners captured in closures can keep removed nodes alive; an \`AbortController\` signal removes many listeners at once.
- **Do not** mutate DOM nodes owned by a framework; the framework's next render will overwrite or conflict with your changes.`,
    },
    prerequisites: ['concept:data-structures', 'concept:event-loop'],
    related: ['concept:react-components', 'concept:single-page-applications', 'concept:cross-site-scripting', 'concept:event-driven-architecture', 'concept:fetch-and-ajax'],
    alternatives: [],
    misconceptions: [
      'The DOM is the HTML source file: it is a live object tree that scripts and the parser\'s error correction can make differ from the original HTML.',
      'stopPropagation() prevents the default action: that is preventDefault(); stopPropagation() only stops the event travelling to other listeners.',
      'Event handlers run in parallel: they run one at a time on the main thread, and a slow handler delays all others.',
      'Changing an element\'s style repaints the screen immediately: the browser batches style, layout and paint until the next rendering opportunity.',
    ],
    tradeoffs: [
      'Direct DOM manipulation gives fine control and low overhead, but scales poorly in complexity compared with declarative rendering.',
      'Event delegation reduces listeners and handles dynamic content, but complicates handling of non-bubbling events and nested components.',
      'Synchronous handlers are simple, but heavy work in them hurts input responsiveness; moving work off the main thread adds messaging complexity.',
    ],
    failureModes: [
      'Scripts query elements before the document has been parsed, so querySelector returns null.',
      'Untrusted text assigned to innerHTML executes attacker scripts (XSS).',
      'Forgetting preventDefault() in a submit handler causes a full page reload.',
      'Interleaved layout reads and writes cause visible jank (forced synchronous layout).',
      'Listeners never removed on long-lived pages leak memory.',
    ],
    references: [
      { title: 'MDN: Document Object Model (DOM)', url: 'https://developer.mozilla.org/en-US/docs/Web/API/Document_Object_Model', kind: 'reference' },
      { title: 'MDN: EventTarget.addEventListener()', url: 'https://developer.mozilla.org/en-US/docs/Web/API/EventTarget/addEventListener', kind: 'reference' },
      { title: 'WHATWG DOM Standard', url: 'https://dom.spec.whatwg.org/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:dom-and-events:1',
        prompt: 'A form\'s submit handler logs the input, but the page reloads immediately afterwards. What is the most likely fix?',
        options: [
          'Call `event.preventDefault()` in the submit handler',
          'Call `event.stopPropagation()` in the submit handler',
          'Return `true` from the handler',
          'Attach the handler with `innerHTML` instead',
        ],
        answerIndex: 0,
        explanation: 'Submitting a form has a default action (navigating to the form target). preventDefault() cancels that default; stopPropagation() only stops the event reaching other listeners and does not stop the navigation.',
        depth: 1,
      },
      {
        id: 'check:dom-and-events:2',
        prompt: 'A click lands on a `<button>` inside an `<li>` inside a `<ul>`. Each element has a click listener registered without `capture`. In what order do the listeners run?',
        options: ['ul, li, button', 'Only the button listener runs', 'button, li, ul', 'In an unspecified order'],
        answerIndex: 2,
        explanation: 'Non-capturing listeners run in the bubble phase, which travels from the target outwards. Capturing listeners (capture: true) would run in the opposite direction, before the target.',
        depth: 3,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:fetch-and-ajax',
    name: 'Fetch API and AJAX',
    aliases: ['fetch', 'AJAX', 'XMLHttpRequest', 'XHR', 'axios', 'asynchronous HTTP requests'],
    category: 'web',
    summary: 'Making HTTP requests from JavaScript without reloading the page, using the promise-based fetch() API (or the older XMLHttpRequest).',
    depths: {
      0: `Fetch lets a web page quietly ask a server for fresh information without reloading the whole page, like texting a shop to ask whether an item is in stock instead of walking back in. The page keeps working while it waits and updates just the relevant part when the answer arrives.`,
      1: `This is how frontend code talks to APIs. Recognise it by \`fetch(\`, \`axios.\`, \`new XMLHttpRequest()\`, legacy \`$.ajax\`, and data-fetching hooks that wrap it (\`useQuery\`, \`useSWR\`). Calls are usually centralised in a module such as \`api.ts\`, \`client.ts\` or \`services/\`, which adds the base URL, headers, JSON parsing and error handling. Modern Node.js versions also provide a global \`fetch\`, so the same API appears in server code.`,
      2: `Key options: \`method\`, \`headers\`, \`body\` (string, \`FormData\`, \`Blob\`, \`URLSearchParams\`), \`credentials\` (\`'omit' | 'same-origin' | 'include'\`), \`mode\`, \`cache\`, \`signal\`. The \`Response\` exposes \`status\`, \`ok\`, \`headers\` and body readers \`json()\`, \`text()\`, \`blob()\`, plus \`body\` as a stream.

Illustrative example:

\`\`\`ts
async function getTasks(signal?: AbortSignal): Promise<unknown> {
  const res = await fetch('/api/tasks', { headers: { Accept: 'application/json' }, signal });
  if (!res.ok) {
    throw new Error('GET /api/tasks failed with status ' + res.status); // fetch does not throw on 4xx/5xx
  }
  return res.json(); // still unvalidated: check the shape before trusting it
}

// fetch has no default timeout; give it one
const tasks = await getTasks(AbortSignal.timeout(5000));
\`\`\``,
      3: `\`fetch()\` builds a Request and runs the WHATWG Fetch algorithm: it applies Content Security Policy and mixed-content checks, sets the request mode (for cross-origin requests it adds an \`Origin\` header and may first send a CORS preflight), consults the HTTP cache, reuses a pooled connection and sends the request.

- The returned promise **resolves as soon as the response headers arrive**. The body is a stream read later by \`json()\`/\`text()\`; it can be consumed only once (\`bodyUsed\`).
- The promise **rejects only** on network failure, a blocked CORS response (with details deliberately hidden from scripts), or abort. HTTP error statuses resolve normally.
- Cookies are attached according to \`credentials\` and the cookies' \`SameSite\` attributes.

The original AJAX API, XMLHttpRequest, is event-based (\`readyState\` changes, \`onload\`). Both keep the UI responsive because waiting happens outside JavaScript; completion is delivered back through the event loop.`,
      4: `- **HTTP**: methods, headers, status codes and bodies are what fetch sends and receives.
- **Asynchronous programming**: promises represent a value that will exist later; \`async\`/\`await\` is syntax over promise chaining; rejection propagates like an exception.
- **Event loop**: callbacks run as tasks and microtasks on the single main thread.
- **Same-origin policy and CORS**: determine whether a script may read a cross-origin response.
- **JSON**: the usual body format.`,
      5: `- **Timeouts**: there is no default timeout; always pass a signal (\`AbortSignal.timeout(ms)\` or an \`AbortController\`).
- **Race conditions**: responses can arrive out of order (type-ahead search), letting stale results overwrite fresh ones. Abort the previous request or ignore responses for superseded inputs.
- **Retries**: retry only idempotent requests (or use idempotency keys), with exponential backoff and jitter.
- **Waterfalls**: sequential \`await\`s for independent requests add their latencies; start them together with \`Promise.all\`, or fetch at the route/server level.
- **Error taxonomy**: distinguish network errors, CORS failures (reported only as a generic TypeError), HTTP errors and parse/validation errors; each needs different UX.
- **Caching libraries** (TanStack Query, SWR) add deduplication, caching and revalidation at the cost of stale-data semantics you must understand.
- **Uploads**: XMLHttpRequest still offers upload progress events, which fetch does not provide.
- **When not to use it**: server push or bidirectional real-time messaging fits Server-Sent Events or WebSockets better than polling.`,
    },
    prerequisites: ['concept:http', 'concept:asynchronous-programming', 'concept:json'],
    related: ['concept:rest-api', 'concept:cors', 'concept:single-page-applications', 'concept:react-hooks', 'concept:retries-and-backoff'],
    alternatives: [],
    misconceptions: [
      'fetch rejects on 404 or 500 responses: it resolves; only network failures, CORS blocks and aborts reject.',
      'await fetch() means the whole body has downloaded: it resolves when headers arrive; reading the body is a second asynchronous step.',
      'AJAX requires XML: the name is historical; JSON is the usual format today.',
      'mode: "no-cors" fixes CORS errors: it produces an opaque response whose body and status the script cannot read.',
    ],
    tradeoffs: [
      'Raw fetch is standard and dependency-free; wrapper libraries add interceptors, retries and caching at the cost of size and abstraction.',
      'Client-side fetching makes pages interactive quickly but can create request waterfalls compared with fetching on the server.',
      'Aggressive client caching reduces load and latency but risks showing stale data.',
    ],
    failureModes: [
      'HTTP error responses treated as success because response.ok was never checked.',
      'Requests hanging indefinitely without a timeout or abort signal.',
      'Out-of-order responses rendering stale data.',
      'Reading a response body twice, which fails because the stream was already consumed.',
      'Cookies not sent cross-origin because credentials was not set to include.',
    ],
    references: [
      { title: 'MDN: Fetch API', url: 'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API', kind: 'reference' },
      { title: 'WHATWG Fetch Standard', url: 'https://fetch.spec.whatwg.org/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:fetch-and-ajax:1',
        prompt: 'Which code correctly treats a 500 response from fetch as an error?',
        options: [
          '`try { await fetch(url) } catch (e) { /* handles the 500 here */ }`',
          '`fetch(url, { mode: "no-cors" })`',
          '`fetch(url).catch(handle500)` on its own',
          '`const r = await fetch(url); if (!r.ok) throw new Error("HTTP " + r.status)`',
        ],
        answerIndex: 3,
        explanation: 'A 500 response resolves the fetch promise, so catch blocks never see it. The code must inspect response.ok (or status). no-cors makes the response unreadable rather than handling errors.',
        depth: 2,
      },
      {
        id: 'check:fetch-and-ajax:2',
        prompt: 'A search box sends a fetch on every keystroke, and sometimes results for an older query replace the newer ones. What is the best fix?',
        options: [
          'Increase server capacity so responses come back faster',
          'Abort the previous request (AbortController) or ignore responses whose query is no longer current',
          'Switch to XMLHttpRequest',
          'Add `cache: "no-store"` to every request',
        ],
        answerIndex: 1,
        explanation: 'Network latency varies per request, so responses can arrive out of order no matter how fast the server is. Cancelling superseded requests, or checking that a response matches the latest input, removes the race.',
        depth: 5,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:single-page-applications',
    name: 'Single-page applications',
    aliases: ['SPA', 'client-side rendering', 'client-side routing', 'CSR'],
    category: 'frontend',
    summary: 'Web apps that load one HTML shell and then render views and navigate in the browser with JavaScript, fetching data from APIs.',
    depths: {
      0: `A single-page application loads one web page once, then swaps parts of it in and out as you click around, instead of asking the server for a whole new page each time. It is like a stage where the scenery changes without the audience moving to a new theatre. After the first load it feels quick, because only data travels, not whole pages.`,
      1: `SPAs are the common architecture for interactive frontends: one HTML shell, a JavaScript bundle that renders everything, client-side routing and API calls for data. Recognise them by:

- An \`index.html\` with a near-empty body such as \`<div id="root"></div>\`.
- An entry file (\`main.tsx\`, \`index.tsx\`) calling \`createRoot(...).render(...)\` or a framework equivalent.
- Router libraries (\`react-router\`, \`vue-router\`, \`@tanstack/router\`) and bundler config (\`vite.config.ts\`, \`webpack.config.js\`) producing a \`dist/\` folder.
- A server or CDN rule that serves \`index.html\` for unknown paths so deep links work.`,
      2: `Illustrative example: a minimal History API router.

\`\`\`ts
const routes: Record<string, () => string> = {
  '/': () => '<h1>Home</h1>',
  '/about': () => '<h1>About</h1>',
};

function render(path: string) {
  const view = routes[path] ?? (() => '<h1>Not found</h1>');
  document.querySelector('#app')!.innerHTML = view(); // static, trusted templates only
}

document.addEventListener('click', (e) => {
  const link = (e.target as Element).closest('a[data-link]');
  if (!link) return;
  e.preventDefault();                                  // no full page load
  history.pushState({}, '', link.getAttribute('href'));
  render(location.pathname);
});
window.addEventListener('popstate', () => render(location.pathname)); // back/forward
render(location.pathname);
\`\`\`

Real apps use a router library, code-split routes with dynamic \`import()\`, and configure the dev server or host with a history fallback to \`index.html\`.`,
      3: `1. The first navigation downloads the HTML shell, then the JavaScript bundle(s); the script reads \`location\`, renders the matching view into the DOM and starts fetching data.
2. Later navigations are intercepted: link clicks call \`preventDefault()\`, \`history.pushState\` changes the URL without a request, and the router renders the new view. Back/forward buttons fire \`popstate\`.
3. Application state lives in memory (component state, stores) and is lost on reload unless persisted in the URL or storage.
4. Code splitting loads route chunks lazily via dynamic \`import()\`; bundlers give chunks content-hashed names so they can be cached for a long time.

Server-side rendering (SSR) and static generation variants render HTML on the server first and then **hydrate**: client JavaScript attaches to the existing markup, which requires the client's first render to match the server's HTML.`,
      4: `- **Client-server model**: the SPA is a client of one or more APIs.
- **DOM and events**: views are DOM trees updated in response to events.
- **URLs and the History API**: the URL is application state that must survive reloads and sharing.
- **Asynchronous fetching**: data arrives after the shell renders, so loading and error states are part of the design.
- **Module bundling**: dependency graphs, tree shaking and chunking determine what the browser downloads.`,
      5: `- **First load**: large bundles delay first content and interactivity, especially on low-end devices. Mitigate with code splitting, SSR/static generation and streaming.
- **SEO and link previews**: crawlers that do not execute JavaScript see an empty shell; prerendering or SSR helps.
- **Security**: all client code and configuration is public. API keys in the bundle are exposed, and hiding a route does not protect data; the API must enforce authorization.
- **Version skew**: after a deploy, open tabs run old code against a new API, and lazy chunks deleted from the server cause chunk-load errors. Keep old assets for a while and handle reload prompts.
- **Accessibility**: client-side navigation must move focus and announce route changes, which browsers do automatically for full page loads.
- **Long-lived pages** make memory leaks and stale state (e.g. after logout) more visible.
- **When not to use**: content-heavy sites with little interactivity (docs, blogs, marketing) are usually better as server-rendered or static multi-page sites with progressive enhancement.`,
    },
    prerequisites: ['concept:dom-and-events', 'concept:fetch-and-ajax'],
    related: ['concept:react-components', 'concept:react-hooks', 'concept:client-server-model', 'concept:rest-api', 'concept:cors'],
    alternatives: [],
    misconceptions: [
      'SPAs stop talking to the server after loading: they fetch data continuously; only full-page reloads are avoided.',
      'Hiding a route or button in the client protects the data behind it: anyone can call the API directly, so the server must authorize every request.',
      'SPA means React: any framework (or none) can build an SPA, and React can also be used for server-rendered multi-page apps.',
      'Environment variables used at build time stay secret: anything bundled into client JavaScript can be read by users.',
    ],
    tradeoffs: [
      'Fast in-app navigation and rich interactivity versus a heavier first load.',
      'A clean API/client split versus more complexity in the client (routing, state, auth handling).',
      'Client rendering simplifies hosting (static files) but hurts SEO and first paint compared with server rendering.',
    ],
    failureModes: [
      'Refreshing a deep link returns 404 because the server has no history fallback to index.html.',
      'Chunk-load errors after a deploy removes old bundle files that open tabs still reference.',
      'Secrets shipped in the JavaScript bundle.',
      'Stale user data left in memory after logout.',
      'Very large bundles making the app unusable on slow mobile connections.',
    ],
    references: [
      { title: 'MDN Glossary: SPA (Single-page application)', url: 'https://developer.mozilla.org/en-US/docs/Glossary/SPA', kind: 'reference' },
      { title: 'MDN: History API', url: 'https://developer.mozilla.org/en-US/docs/Web/API/History_API', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:single-page-applications:1',
        prompt: 'In an SPA, navigating to /projects/7 by clicking works, but refreshing the browser on /projects/7 returns a server 404. Why?',
        options: [
          'The browser\'s router has a bug with numeric ids',
          'The API server is down',
          'The server has no route for /projects/7; it must fall back to serving index.html so the client router can handle the path',
          'Cookies are not sent on refresh',
        ],
        answerIndex: 2,
        explanation: 'Clicking uses pushState, so no request for /projects/7 is made. A refresh asks the server for that path directly; without a history fallback the server has nothing to return.',
        depth: 1,
      },
      {
        id: 'check:single-page-applications:2',
        prompt: 'Which statement about secrets in an SPA is correct?',
        options: [
          'Anything shipped in the JavaScript bundle can be read by users, so secrets must stay on a server',
          'Build-time environment variables are secret as long as they are not displayed on screen',
          'Minification hides API keys well enough',
          'Obfuscating the key string makes it safe to ship',
        ],
        answerIndex: 0,
        explanation: 'The browser must download and run the bundle, so users (and attackers) can read every string in it. Minification and obfuscation only slow reading down. Keep secrets server-side and expose a narrow API instead.',
        depth: 5,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:react-components',
    name: 'React components',
    aliases: ['React', 'JSX', 'TSX', 'function components', 'props', 'reconciliation', 'virtual DOM'],
    category: 'frontend',
    summary: 'Reusable functions that describe a piece of UI from props and state, which React renders and efficiently updates in the DOM.',
    depths: {
      0: `React components are reusable building blocks for a user interface, like LEGO pieces: a button, a task card, a whole page built from smaller pieces. You describe what each piece should look like for the current information, and React works out how to update the screen when that information changes.`,
      1: `In a React app the whole UI is a tree of components. Recognise them by:

- \`.jsx\`/\`.tsx\` files and Capitalised functions returning JSX: \`function TaskList({ tasks }) { return <ul>...</ul> }\`.
- A root render call: \`createRoot(document.getElementById('root')!).render(<App />)\`.
- A \`components/\` folder, props passed like HTML attributes, and \`children\` for composition.
- Older code may use class components (\`class X extends React.Component\`).

Data flows **down** through props; events flow **up** through callback props such as \`onSave\` or \`onToggle\`.`,
      2: `Illustrative example:

\`\`\`tsx
type Task = { id: string; title: string; done: boolean };

function TaskItem({ task, onToggle }: { task: Task; onToggle: (id: string) => void }) {
  return (
    <li>
      <label>
        <input type="checkbox" checked={task.done} onChange={() => onToggle(task.id)} />
        {task.title}
      </label>
    </li>
  );
}

export function TaskList({ tasks, onToggle }: { tasks: Task[]; onToggle: (id: string) => void }) {
  if (tasks.length === 0) return <p>No tasks yet.</p>;
  return <ul>{tasks.map((t) => <TaskItem key={t.id} task={t} onToggle={onToggle} />)}</ul>;
}
\`\`\`

Key points: props are read-only; \`key\` gives list items a stable identity; text inside \`{}\` is escaped automatically; JSX compiles to plain function calls that create element objects.`,
      3: `Rendering calls your component function, which returns a tree of **React elements**: plain objects such as \`{ type, props, key }\`. React keeps a **fiber tree**, one fiber per mounted component instance, holding its state, props and pending effects.

When something changes (a state setter, a parent re-render, a context value), React:

1. **Render phase**: re-runs the affected components to get new element trees. With concurrent features this work can be paused, discarded and restarted, which is why rendering must be pure.
2. **Reconciliation**: compares new elements with the previous ones. A different element type at the same position unmounts the old subtree (losing its state) and mounts a new one; the same type updates props and recurses; children in lists are matched by \`key\`.
3. **Commit phase**: applies the minimal DOM mutations, then runs layout effects and schedules passive effects.`,
      4: `- **Pure functions**: the same props and state should produce the same output, with side effects kept out of rendering.
- **Trees and diffing**: computing a minimal edit script between two arbitrary trees is expensive (classic algorithms are cubic in the number of nodes), so React uses linear-time heuristics based on element type and keys.
- **Declarative vs imperative**: you describe the target UI; React derives the operations.
- **Immutability and reference equality**: change is detected cheaply by comparing references, so state should be replaced, not mutated.
- **DOM and events**: the platform React ultimately drives.`,
      5: `- **Re-render cost**: a parent re-render re-runs its children by default. Usually cheap, but large lists or expensive render logic call for moving state down, \`memo\`, or list virtualisation.
- **Keys**: array indexes as keys in lists that reorder, insert or delete attach state to the wrong item.
- **Component identity**: defining a component inside another component's body creates a new type every render, remounting it and losing state.
- **Granularity**: very small components cause prop drilling; very large ones mix concerns. Context avoids drilling but re-renders every consumer when its value changes.
- **Server Components** render on the server with no client JavaScript, but cannot use state or effects and add bundler/server complexity.
- **Escaping**: JSX text is safe, but \`dangerouslySetInnerHTML\` and user-controlled URLs (e.g. \`javascript:\` schemes) bypass that protection.
- **When not to use React**: mostly static content, or tiny widgets where a framework runtime outweighs the benefit.`,
    },
    prerequisites: ['concept:dom-and-events', 'concept:functions-and-call-stack'],
    related: ['concept:react-hooks', 'concept:single-page-applications', 'concept:cross-site-scripting', 'concept:separation-of-concerns'],
    alternatives: [],
    misconceptions: [
      'Re-rendering means the DOM is rebuilt: re-rendering re-runs component functions; the DOM changes only where the output differs.',
      'A child component can modify its props: props are read-only; children ask parents to change data through callbacks.',
      'Using the array index as key is always fine: it breaks state and focus for lists that reorder, insert or delete items.',
      'The virtual DOM makes React faster than any hand-written DOM code: it makes declarative updates reasonably fast; carefully written manual updates can be faster.',
    ],
    tradeoffs: [
      'Declarative components make UI predictable and composable, at the cost of a runtime and re-render overhead.',
      'Lifting state up keeps data consistent but causes more components to re-render; local state is faster but harder to share.',
      'Context removes prop drilling but broadens re-renders; external stores with selectors scale better but add a dependency.',
    ],
    failureModes: [
      'State lost on every render because a component was defined inside another component.',
      'State or focus attached to the wrong list item because index keys were used.',
      'Infinite render loops from setting state during rendering.',
      'XSS through dangerouslySetInnerHTML with unsanitised content.',
      'Sluggish UI from rendering thousands of rows without virtualisation.',
    ],
    references: [
      { title: 'React: Your First Component', url: 'https://react.dev/learn/your-first-component', kind: 'official' },
      { title: 'React: Render and Commit', url: 'https://react.dev/learn/render-and-commit', kind: 'official' },
      { title: 'React: Preserving and Resetting State', url: 'https://react.dev/learn/preserving-and-resetting-state', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:react-components:1',
        prompt: 'A list renders `tasks.map((t, i) => <TaskItem key={i} task={t} />)` and each TaskItem keeps local "editing" state. After deleting the first task, the second task shows the first one\'s editing state. Why?',
        options: [
          'Index keys make React match items by position, so state stays with the position rather than the task',
          'React has a bug with list deletions',
          'Keys must be strings, and numbers are ignored',
          'useState is shared globally between components of the same type',
        ],
        answerIndex: 0,
        explanation: 'React uses keys to decide which old fiber (with its state) corresponds to which new element. With index keys, the element now at index 0 inherits the state that belonged to index 0. Stable ids such as task.id keep state with the right task.',
        depth: 2,
      },
      {
        id: 'check:react-components:2',
        prompt: 'What does React do when a component\'s state changes?',
        options: [
          'Rebuilds the entire page DOM from scratch',
          'Patches the DOM text directly without running the component',
          'Re-runs the component (and by default its children), compares the new element tree with the previous one, and applies only the needed DOM changes',
          'Reloads the page to apply the new state',
        ],
        answerIndex: 2,
        explanation: 'State changes trigger a render phase (calling component functions) and reconciliation, followed by a commit of minimal DOM mutations. Re-running functions is not the same as rebuilding the DOM.',
        depth: 3,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:react-hooks',
    name: 'React hooks',
    aliases: ['hooks', 'useState', 'useEffect', 'useMemo', 'useCallback', 'useRef', 'useContext', 'custom hooks'],
    category: 'frontend',
    summary: 'Functions such as useState and useEffect that let function components keep state, synchronise with external systems and reuse logic.',
    depths: {
      0: `Hooks are how a React component remembers things and reacts to changes. They give a building block a small notebook (to remember what you typed) and an alarm clock (to do something after it appears on screen). They are special functions whose names start with "use".`,
      1: `Hooks hold component state (\`useState\`, \`useReducer\`), synchronise with external systems (\`useEffect\`: subscriptions, timers, data fetching), cache computations (\`useMemo\`, \`useCallback\`), keep mutable values and DOM references (\`useRef\`) and read shared context (\`useContext\`).

Recognise them as \`use*\` calls at the top of component bodies, dependency arrays such as \`[projectId]\`, custom hooks in \`hooks/\` folders (\`useTasks\`, \`useAuth\`), and library hooks (\`useQuery\`, \`useNavigate\`).`,
      2: `Rules: call hooks only at the top level of a component or custom hook (never inside loops, conditions or nested functions). Use functional updates (\`setCount(c => c + 1)\`) when the next state depends on the previous one.

Illustrative example:

\`\`\`tsx
import { useEffect, useState } from 'react';

function useTasks(projectId: string) {
  const [tasks, setTasks] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/projects/' + projectId + '/tasks', { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
      .then(setTasks)
      .catch((e) => { if (e.name !== 'AbortError') setError(String(e)); });
    return () => controller.abort();   // cleanup when projectId changes or on unmount
  }, [projectId]);

  return { tasks, error };
}
\`\`\``,
      3: `React stores hook state on the component's fiber as an **ordered list**. On each render the n-th hook call reads the n-th slot, which is why the call order must be identical on every render.

- **State**: a setter enqueues an update and schedules a re-render; the new value appears on the next render, not in the current function's variables.
- **Effects**: after React commits DOM changes, it compares each effect's dependency array with the previous one using \`Object.is\`. If any dependency changed (or there is no array), it runs the previous cleanup and then the new effect. \`useEffect\` usually runs after the browser paints; \`useLayoutEffect\` runs after DOM mutation but before paint.
- **Closures**: every render creates new functions that capture that render's props and state. A callback or effect that outlives its render keeps seeing old values (a "stale closure").
- **StrictMode** in development mounts, unmounts and remounts components to expose effects without proper cleanup.`,
      4: `- **Closures and lexical scope**: functions capture the variables of the render that created them.
- **Reference vs structural equality**: dependency comparison is by reference, so a new object or function literal counts as a change on every render.
- **Synchronisation as an idempotent process**: an effect should be safe to run, clean up and run again.
- **Memoisation**: caching a pure computation keyed by its inputs.
- **Components and pure rendering**: hooks only work inside React's render cycle.`,
      5: `- **Unnecessary effects**: using effects for derived data or event-driven logic causes extra renders and bugs. Compute during render, or handle the change in the event handler.
- **Fetching in effects** causes request waterfalls and races; routers, frameworks and data libraries (e.g. TanStack Query) handle caching, deduplication and cancellation.
- **Dependency arrays**: omitting dependencies yields stale values; including unstable objects or functions re-runs the effect each render. Restructure code rather than silencing the lint rule.
- **Memoisation cost**: \`useMemo\`/\`useCallback\` cost memory and comparisons and are performance hints, not guarantees; use them for expensive work or referential stability that a memoised child or dependency needs. The React Compiler, where adopted, automates much of this.
- **Global state**: context plus state re-renders every consumer; external stores read through \`useSyncExternalStore\` with selectors scale better.
- **Limits**: hooks cannot be used in class components or in plain functions called outside rendering.`,
    },
    prerequisites: ['concept:react-components', 'concept:functions-and-call-stack'],
    related: ['concept:fetch-and-ajax', 'concept:single-page-applications', 'concept:caching', 'concept:asynchronous-programming'],
    alternatives: ['concept:classes-and-objects'],
    misconceptions: [
      'Calling a state setter updates the variable immediately: the new value is only visible on the next render.',
      'useEffect with an empty dependency array runs exactly once: in development StrictMode it runs, cleans up and runs again, and it re-runs whenever the component remounts.',
      'useMemo guarantees the cached value is kept: React treats it as a performance optimisation and code must stay correct without it.',
      'Hooks may be called conditionally if the condition rarely changes: any change in call order corrupts which state belongs to which hook.',
    ],
    tradeoffs: [
      'Custom hooks make stateful logic reusable without wrappers, but hide data flow inside function calls.',
      'Effects are flexible but easy to misuse; dedicated data-fetching libraries are more robust but add concepts.',
      'Memoisation can prevent expensive work but adds complexity and memory use when applied indiscriminately.',
    ],
    failureModes: [
      'Infinite render loops when an effect sets state that is also one of its dependencies.',
      'Stale closures, e.g. a setInterval callback that always sees the initial state.',
      'Race conditions where a slow earlier fetch overwrites a newer result.',
      'Leaked subscriptions or timers because an effect returned no cleanup.',
      'Runtime errors about a changed number of hooks after a hook was called conditionally.',
    ],
    references: [
      { title: 'React: Built-in Hooks', url: 'https://react.dev/reference/react/hooks', kind: 'official' },
      { title: 'React: Rules of Hooks', url: 'https://react.dev/reference/rules/rules-of-hooks', kind: 'official' },
      { title: 'React: You Might Not Need an Effect', url: 'https://react.dev/learn/you-might-not-need-an-effect', kind: 'official' },
      { title: 'React: useEffect', url: 'https://react.dev/reference/react/useEffect', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:react-hooks:1',
        prompt: 'Inside a click handler, with `count` currently 0, the code runs `setCount(count + 1); setCount(count + 1);`. What is `count` after the re-render?',
        options: ['2', '0', 'An error is thrown', '1'],
        answerIndex: 3,
        explanation: 'Both calls use the same captured value (0), so both request "set to 1". To apply two increments, use the functional form setCount(c => c + 1), which receives the latest queued state.',
        depth: 2,
      },
      {
        id: 'check:react-hooks:2',
        prompt: 'Why must hooks be called in the same order on every render?',
        options: [
          'JavaScript requires functions to be called in a fixed order',
          'React identifies each hook\'s stored state by its position in the component\'s list of hook calls',
          'Hooks are compiled into class methods',
          'It is only a style convention enforced by linters',
        ],
        answerIndex: 1,
        explanation: 'Hooks have no names at runtime; React matches the n-th call to the n-th stored slot. Skipping or reordering a call shifts every later hook onto the wrong state, so the order is a correctness rule, not a style rule.',
        depth: 3,
      },
    ],
    source: 'curated',
  },

  // ---------------------------------------------------------------------------------------------
  {
    id: 'concept:cors',
    name: 'CORS (Cross-Origin Resource Sharing)',
    aliases: ['CORS', 'cross-origin requests', 'preflight', 'Access-Control-Allow-Origin', 'same-origin policy'],
    category: 'web',
    summary: 'A browser mechanism that lets a server declare which other origins may read its responses, relaxing the same-origin policy.',
    depths: {
      0: `Your browser has a safety rule: a page from one website cannot freely read data from another website, just as a receptionist will not hand your mail to a stranger. CORS is how a website tells the browser "pages from this other site may read my answers". It is a permission note that browsers respect, not a lock on the server.`,
      1: `CORS appears when a frontend served from one origin (say \`http://localhost:5173\`) calls an API on another (\`http://localhost:3000\` or \`https://api.example.com\`). Recognise it by:

- Middleware: \`cors()\` in Express, \`@fastify/cors\`, \`CORSMiddleware\` in FastAPI/Starlette, \`flask_cors\`.
- Headers such as \`Access-Control-Allow-Origin\` in server or reverse-proxy configuration.
- Dev-server proxies (e.g. \`server.proxy\` in \`vite.config.ts\`) that make API calls same-origin during development.
- Browser console errors mentioning "blocked by CORS policy".`,
      2: `Request header: \`Origin\`. Response headers: \`Access-Control-Allow-Origin\`, \`Access-Control-Allow-Credentials\`, \`Access-Control-Allow-Methods\`, \`Access-Control-Allow-Headers\`, \`Access-Control-Expose-Headers\`, \`Access-Control-Max-Age\`, and \`Vary: Origin\` when the allowed origin is chosen per request.

Illustrative example: Express with the \`cors\` package.

\`\`\`ts
import express from 'express';
import cors from 'cors';

const app = express();
const allowed = new Set(['https://app.example.com', 'http://localhost:5173']);

app.use(cors({
  // Allowlist exact origins. Requests without an Origin header (curl, server-to-server) are not
  // governed by CORS at all, so they are let through here and must be handled by authentication.
  origin: (origin, callback) => callback(null, !origin || allowed.has(origin)),
  credentials: true,          // allow cookies; requires an exact origin, never '*'
  methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  maxAge: 600,                // let browsers cache preflight results (seconds)
}));
\`\`\``,
      3: `An **origin** is the triple (scheme, host, port). For a cross-origin request the browser adds an \`Origin\` header and then:

- **Simple requests** (GET, HEAD or POST with only CORS-safelisted headers and a \`Content-Type\` of \`text/plain\`, \`application/x-www-form-urlencoded\` or \`multipart/form-data\`) are sent directly. The browser then checks \`Access-Control-Allow-Origin\` and either exposes the response to the script or hides it.
- **Other requests** (PUT/DELETE, \`Content-Type: application/json\`, custom headers such as \`Authorization\`) first trigger a **preflight**: an \`OPTIONS\` request with \`Access-Control-Request-Method\` and \`Access-Control-Request-Headers\`. Only if the preflight response permits them is the real request sent.
- **Credentials**: when cookies or HTTP auth are included, the response must name the exact origin and send \`Access-Control-Allow-Credentials: true\`; the wildcard \`*\` is rejected.

Preflight results may be cached for \`Access-Control-Max-Age\` seconds, subject to browser-imposed caps.`,
      4: `- **Same-origin policy (SOP)**: the browser's core isolation rule. Scripts from one origin cannot read responses or DOM from another, because the browser automatically attaches ambient credentials (cookies) to requests; without SOP, any site could read your webmail through your logged-in browser.
- **CORS** is a controlled, server-opted relaxation of SOP, specified in the WHATWG Fetch Standard.
- **Threat model**: the attacker is a malicious page running in the victim's browser, not a client the attacker fully controls.

Prerequisite ideas: HTTP methods and headers, cookies, URLs and origins.`,
      5: `- **Not access control**: non-browser clients (curl, scripts, servers) ignore CORS entirely. Protect APIs with authentication and authorization.
- **CSRF still matters**: simple cross-site requests reach the server and run their side effects even when the response is unreadable. Use \`SameSite\` cookies, CSRF tokens, or require a non-simple content type/header.
- **Reflecting any origin with credentials** lets every website read authenticated data. Also beware the \`null\` origin (sandboxed iframes, local files) and sloppy suffix or regex matching (\`example.com.evil.net\`).
- **Caching**: dynamic origin reflection without \`Vary: Origin\` lets shared caches serve one origin's CORS headers to another.
- **Preflight latency** adds a round trip; raise \`Max-Age\`, or avoid cross-origin calls entirely by serving the frontend and API from one origin behind a reverse proxy.
- **Auth middleware ordering**: preflights carry no credentials, so authentication that rejects \`OPTIONS\` requests breaks every non-simple call.`,
    },
    prerequisites: ['concept:http', 'concept:fetch-and-ajax'],
    related: ['concept:authentication', 'concept:cross-site-scripting', 'concept:middleware', 'concept:single-page-applications'],
    alternatives: [],
    misconceptions: [
      'CORS protects my API from unauthorized clients: only browsers enforce it; any other client can call the API directly.',
      'A CORS error means the server rejected the request: the server may have processed it fully; the browser merely hid the response from the script.',
      'Access-Control-Allow-Origin: * works together with cookies: credentialed requests require an exact origin and Allow-Credentials: true.',
      'Setting mode: "no-cors" on the client fixes CORS: it returns an opaque response that the script cannot read.',
    ],
    tradeoffs: [
      'A permissive CORS policy simplifies integration but widens which sites can read responses in users\' browsers.',
      'Serving API and frontend from one origin avoids CORS and preflights but couples their deployment and routing.',
      'Long preflight caching reduces latency but delays the effect of policy changes.',
    ],
    failureModes: [
      'Reflecting arbitrary origins with credentials, leaking authenticated data to any website.',
      'Authentication middleware rejecting OPTIONS preflights, breaking all JSON requests.',
      'Missing Vary: Origin causing caches to serve wrong CORS headers.',
      'Assuming CORS prevents CSRF and leaving state-changing endpoints unprotected.',
      'A development proxy hiding CORS problems that only appear in production.',
    ],
    references: [
      { title: 'MDN: Cross-Origin Resource Sharing (CORS)', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS', kind: 'reference' },
      { title: 'MDN: Same-origin policy', url: 'https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy', kind: 'reference' },
      { title: 'WHATWG Fetch Standard (CORS protocol)', url: 'https://fetch.spec.whatwg.org/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:cors:1',
        prompt: 'Your API\'s CORS policy only allows https://app.example.com, yet a Python script on a server can still call it successfully. Why?',
        options: [
          'The CORS configuration is broken',
          'CORS is enforced by browsers, not servers, so non-browser clients are unaffected; the API needs authentication and authorization',
          'Python ignores all HTTP headers',
          'The API must block the Python user agent',
        ],
        answerIndex: 1,
        explanation: 'CORS only tells browsers whether a page from another origin may read a response. It is not a server-side access control mechanism, and blocking user agents is trivially bypassed.',
        depth: 1,
      },
      {
        id: 'check:cors:2',
        prompt: 'Which cross-origin request will trigger a CORS preflight?',
        options: [
          'A GET with no custom headers',
          'A POST with `Content-Type: application/x-www-form-urlencoded`',
          'A HEAD request',
          'A POST with `Content-Type: application/json`',
        ],
        answerIndex: 3,
        explanation: 'application/json is not a CORS-safelisted content type, so the browser first sends an OPTIONS preflight. The other requests qualify as simple requests and are sent directly.',
        depth: 3,
      },
    ],
    source: 'curated',
  },
];

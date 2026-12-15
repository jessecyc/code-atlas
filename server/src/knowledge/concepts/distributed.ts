/**
 * Curated concept cards: distributed-systems reliability patterns (BRD FR-10, FR-11, Scenario C).
 *
 * General knowledge only (source: 'curated'). Project-specific roles are produced separately as
 * ConceptInstances with evidence; nothing here claims anything about an analyzed repository.
 * Depth text is markdown; formulas use plain Unicode notation (no LaTeX) so any renderer shows them.
 * Owner: knowledge-ai agent.
 */
import type { Concept } from '@codeatlas/shared';

/** Dedent a markdown template literal and turn `~~~` fence markers into triple-backtick fences. */
function md(strings: TemplateStringsArray, ...values: unknown[]): string {
  let text = strings[0];
  values.forEach((v, i) => {
    text += String(v) + strings[i + 1];
  });
  const lines = text.replace(/^\s*\n/, '').split('\n');
  const indents = lines.filter((l) => l.trim() !== '').map((l) => /^ */.exec(l)![0].length);
  const cut = indents.length > 0 ? Math.min(...indents) : 0;
  return lines
    .map((l) => l.slice(cut))
    .join('\n')
    .replace(/~~~/g, '```')
    .trim();
}

/** Every card in this file is curated general knowledge. */
function card(c: Omit<Concept, 'source'>): Concept {
  return { ...c, source: 'curated' };
}

export const distributedConcepts: Concept[] = [
  // ---------------------------------------------------------------------------
  card({
    id: 'concept:retries-and-backoff',
    name: 'Retries and exponential backoff',
    aliases: ['retry', 'exponential backoff', 'jitter', 'retry policy', 'Retry-After', 'tenacity', 'p-retry'],
    category: 'distributed-systems',
    summary:
      "Automatically repeating a failed operation after a wait that grows with each attempt (exponential backoff) and is randomised (jitter), so transient failures recover without overwhelming a struggling dependency.",
    depths: {
      0: md`
        You phone a friend and the line is busy. You wait a little and try again; if it is still
        busy you wait longer before the next try. And if everyone in town did this at exactly the
        same moments, the line would stay jammed, so each caller waits a slightly random amount.
        That is retrying with backoff and jitter.
      `,
      1: md`
        Typical roles: HTTP clients calling third-party APIs (including LLM APIs that return
        rate-limit or overload errors), database reconnects, message consumers re-processing failed
        messages, and job runners re-running failed tasks.

        How to recognise it in code:
        - decorators/wrappers: Python \`tenacity\` (\`@retry(stop=stop_after_attempt(5), wait=wait_random_exponential(...))\`),
          Node \`p-retry\`, \`async-retry\`, Airflow \`retries=\`/\`retry_delay=\`
        - loops with \`attempt\`, \`max_retries\`, \`2 ** attempt\`, \`sleep\`/\`setTimeout\`, \`random\`
        - handling of HTTP 429/503 and the \`Retry-After\` header; SDK options such as \`max_retries\`
          (many API SDKs retry some errors by default — check before adding another retry layer)
      `,
      2: md`
        Illustrative example (capped exponential backoff with "full jitter"):

        ~~~python
        import random, time

        RETRYABLE = {429, 500, 502, 503, 504}

        def call_with_retries(send, max_attempts=5, base=0.5, cap=20.0):
            for attempt in range(max_attempts):
                resp = send()
                if resp.status_code not in RETRYABLE:
                    return resp                     # success or a non-retryable error
                if attempt == max_attempts - 1:
                    break
                retry_after = resp.headers.get("Retry-After")
                if retry_after and retry_after.isdigit():
                    delay = float(retry_after)      # the server told us how long to wait
                else:
                    delay = random.uniform(0, min(cap, base * 2 ** attempt))   # full jitter
                time.sleep(delay)
            return resp
        ~~~

        Retry only errors that can succeed on a later attempt, and only operations that are safe to
        repeat (idempotent) or protected by an idempotency key.
      `,
      3: md`
        A retry policy decides:
        1. **What is retryable**: timeouts, connection resets, 429 Too Many Requests, 502/503/504 —
           not 400 validation errors or 401/403 authorisation failures.
        2. **How long to wait**: exponential growth with a cap, plus jitter to de-synchronise clients;
           honour \`Retry-After\` when the server provides it.
        3. **When to give up**: a maximum attempt count and/or an overall deadline that fits inside
           the caller's own timeout.
        4. **How to stay safe**: idempotency keys or idempotent operations so a retried request does
           not duplicate side effects.

        Complementary patterns: **circuit breakers** stop calling a dependency that keeps failing,
        and **retry budgets** cap retries to a fraction of total traffic.
      `,
      4: md`
        Backoff schedule for attempt n (0-based), base b and cap c:

        - Exponential: delay_n = min(c, b·2ⁿ)
        - Full jitter: sleep_n ~ Uniform(0, min(c, b·2ⁿ))
        - Equal jitter: sleep_n = d/2 + Uniform(0, d/2), with d = min(c, b·2ⁿ)

        Worst-case total wait is bounded by Σ delay_n. If each attempt fails independently with
        probability p, all k attempts fail with probability pᵏ — but real failures are often
        correlated (an outage fails every attempt), so retries help mainly with transient faults.
        **Amplification**: if each of L layers retries up to r times, the bottom service can receive
        up to (r + 1)ᴸ attempts per original request.

        Prerequisites: error handling, asynchronous programming.
      `,
      5: md`
        Expert considerations:
        - **Retry storms**: synchronized or multi-layer retries can turn a brief overload into an
          outage; retry at one layer, add jitter, and use budgets or circuit breakers.
        - **Non-idempotent operations** (payments, emails, order creation) must not be blindly
          retried; a timeout does not mean the operation failed.
        - **Deadlines**: per-attempt timeouts must fit in the caller's deadline, or retries keep
          running after the user has given up.
        - **Hidden latency**: retries mask errors but add tail latency; record attempt counts in logs
          and metrics so degradation is visible.
        - **LLM calls**: each retry costs tokens and may return a different (non-deterministic) answer;
          prefer the SDK's built-in retry over stacking your own loop on top of it.
      `,
    },
    prerequisites: ['concept:error-handling', 'concept:asynchronous-programming'],
    related: [
      'concept:idempotency-and-deduplication',
      'concept:rate-limiting',
      'concept:queues-and-backpressure',
      'concept:message-brokers',
      'concept:workflow-orchestration',
    ],
    alternatives: [],
    misconceptions: [
      "More retries always increase reliability; beyond a point they amplify load and prolong outages.",
      "Every error should be retried; client errors such as 400 validation failures will fail again.",
      "A fixed delay between retries is fine; synchronized clients then retry in waves (thundering herd).",
      "If a request timed out, it did not happen; the server may have completed it, so retrying can duplicate the effect.",
    ],
    tradeoffs: [
      "More attempts improve the chance of riding out transient faults but increase tail latency and load on the dependency.",
      "Longer backoff caps protect the dependency but slow recovery for the caller.",
      "Retrying at many layers is simple locally but multiplies traffic globally; retrying at one layer needs coordination.",
    ],
    failureModes: [
      "Retry storm: many clients retrying in lockstep overload a recovering service.",
      "Duplicate side effects (double charges, duplicate emails) from retrying non-idempotent operations.",
      "Retries continuing past the caller's deadline, wasting resources on results nobody will use.",
      "Swallowed errors: retries hide a persistent failure until all attempts are exhausted, delaying alerts.",
    ],
    references: [
      { title: 'Exponential backoff (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Exponential_backoff', kind: 'reference' },
      {
        title: "Timeouts, retries, and backoff with jitter (Amazon Builders' Library)",
        url: 'https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/',
        kind: 'reference',
      },
      { title: 'RFC 9110: HTTP Semantics (Retry-After, idempotent methods)', url: 'https://www.rfc-editor.org/rfc/rfc9110', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:retries-and-backoff:1',
        prompt: 'Which error should generally NOT be retried automatically?',
        options: [
          '503 Service Unavailable',
          'A connection timeout',
          '400 Bad Request caused by invalid input',
          '429 Too Many Requests with a Retry-After header',
        ],
        answerIndex: 2,
        explanation: 'A validation error will fail the same way on every attempt; retrying only adds load.',
        depth: 3,
      },
      {
        id: 'check:retries-and-backoff:2',
        prompt: 'Why add random jitter to exponential backoff?',
        options: [
          'To make each retry faster',
          'To de-synchronise many clients so they do not retry in simultaneous waves',
          'To make retries deterministic for testing',
          'To bypass server rate limits',
        ],
        answerIndex: 1,
        explanation: 'Without jitter, clients that failed together retry together, recreating the overload.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:rate-limiting',
    name: 'Rate limiting',
    aliases: ['throttling', 'token bucket', 'leaky bucket', 'quota', '429 Too Many Requests', 'API rate limits'],
    category: 'distributed-systems',
    summary:
      "Controlling how many requests or operations a client may perform per unit of time, to protect services, enforce quotas and share capacity fairly.",
    depths: {
      0: md`
        A theme-park ride lets in a fixed number of people every few minutes. If you arrive when
        the ride is full you wait or come back later. Rate limiting does the same for requests to a
        service, so one eager visitor cannot crowd everyone else out.
      `,
      1: md`
        Typical roles: API servers rejecting excess requests with HTTP 429, login endpoints limiting
        password attempts, and clients throttling their own calls to third-party APIs (for example
        requests-per-minute or tokens-per-minute limits of LLM providers).

        How to recognise it in code:
        - middleware: \`express-rate-limit\`, \`@fastify/rate-limit\`, \`slowapi\`/\`flask-limiter\`, API-gateway config
        - client-side limiters: \`bottleneck\`, \`p-limit\` (concurrency), \`aiolimiter\`, semaphores
        - status 429, \`Retry-After\`, \`RateLimit-*\`/\`X-RateLimit-*\` headers
        - Redis counters with \`INCR\` + \`EXPIRE\`, or token-bucket fields like \`tokens\`, \`refill_rate\`, \`last_refill\`
      `,
      2: md`
        Illustrative example (in-process token bucket):

        ~~~python
        import time

        class TokenBucket:
            def __init__(self, rate_per_sec: float, capacity: float):
                self.rate, self.capacity = rate_per_sec, capacity
                self.tokens, self.last = capacity, time.monotonic()

            def allow(self, cost: float = 1.0) -> bool:
                now = time.monotonic()
                self.tokens = min(self.capacity, self.tokens + (now - self.last) * self.rate)
                self.last = now
                if self.tokens >= cost:
                    self.tokens -= cost
                    return True
                return False          # caller should reject (429) or wait

        limiter = TokenBucket(rate_per_sec=5, capacity=10)   # 5 req/s on average, bursts up to 10
        ~~~

        This works within one process; several server instances need a shared store (or per-instance
        budgets) to enforce a global limit.
      `,
      3: md`
        Common algorithms:
        - **Fixed window counter**: count requests per calendar window; simple, but allows bursts at
          window boundaries.
        - **Sliding window log/counter**: smoother limits at more memory or approximation cost.
        - **Token bucket**: tokens refill at rate r up to capacity b; each request spends tokens —
          allows short bursts while bounding the average.
        - **Leaky bucket**: requests drain at a constant rate — smooths output.

        Distributed enforcement uses atomic operations in a shared store (e.g. Redis scripts) or
        approximate local limits. **Concurrency limits** (max in-flight requests) are a related but
        different control.
      `,
      4: md`
        Token bucket state: tokens(t) = min(b, tokens(t₀) + r·(t − t₀)). A request of cost c is
        admitted iff tokens ≥ c. Over any interval of length T, admitted cost ≤ b + r·T — the
        capacity bounds the burst and r bounds the long-run rate.

        Fixed window with limit L per window W: a client can send L requests at the end of one
        window and L at the start of the next, i.e. up to 2L within a span much shorter than W.

        Prerequisite: the client–server model (who sends requests to whom).
      `,
      5: md`
        Expert considerations:
        - **Keying**: per IP (shared NAT and proxies cause collateral blocking), per user, per API key or
          per tenant; choose by what you need to protect.
        - **Fail-open vs fail-closed** when the limiter's store is unavailable: availability vs protection.
        - **Cost-based limits**: weight requests by expense (e.g. LLM tokens) instead of counting calls.
        - **Clients must cooperate**: honour \`Retry-After\` and back off with jitter, or limits cause retry storms.
        - **Not a complete DoS defence**: volumetric attacks need upstream protection; rate limiting
          mainly protects fairness and downstream capacity.
      `,
    },
    prerequisites: ['concept:client-server-model'],
    related: ['concept:retries-and-backoff', 'concept:queues-and-backpressure', 'concept:middleware', 'concept:http'],
    alternatives: ['concept:queues-and-backpressure'],
    misconceptions: [
      "Rate limiting fully protects against denial-of-service attacks.",
      "A fixed window of 100 requests per minute never allows more than 100 requests in any 60-second span; boundary bursts can reach about 200.",
      "If the server rate-limits, clients do not need their own throttling; uncoordinated clients waste quota on rejected calls and can trigger retry storms.",
    ],
    tradeoffs: [
      "Strict limits protect capacity but reject legitimate bursts; generous burst capacity improves user experience at the risk of overload.",
      "Exact distributed limits require a shared store on the request path (latency, dependency); local approximations are fast but less precise.",
      "Rejecting excess requests keeps latency low; queueing them instead smooths load but adds delay.",
    ],
    failureModes: [
      "Per-IP limits blocking many legitimate users behind one corporate NAT or proxy.",
      "Limiter store outage either blocking all traffic (fail-closed) or removing protection (fail-open).",
      "Clients ignoring 429/Retry-After and retrying immediately, amplifying load.",
    ],
    references: [
      { title: 'Token bucket (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Token_bucket', kind: 'reference' },
      { title: 'Leaky bucket (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Leaky_bucket', kind: 'reference' },
      { title: 'RFC 6585: Additional HTTP Status Codes (429 Too Many Requests)', url: 'https://www.rfc-editor.org/rfc/rfc6585', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:rate-limiting:1',
        prompt: 'What does a token bucket with refill rate 5/s and capacity 10 allow?',
        options: [
          'Exactly 5 requests every second, never more',
          'Bursts of up to 10 requests, with an average of 5 per second over time',
          '10 requests per second on average',
          'Unlimited requests after a 10-second warm-up',
        ],
        answerIndex: 1,
        explanation: 'Capacity bounds the burst size; the refill rate bounds the long-run average.',
        depth: 3,
      },
      {
        id: 'check:rate-limiting:2',
        prompt: 'With a fixed-window limit of 100 requests per minute, what is the most a client can send within a few seconds spanning a window boundary?',
        options: ['100', 'About 200', '50', '1'],
        answerIndex: 1,
        explanation: '100 at the end of one window plus 100 at the start of the next — the known weakness of fixed windows.',
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:queues-and-backpressure',
    name: 'Queues and backpressure',
    aliases: ['work queue', 'job queue', 'bounded queue', 'backpressure', 'flow control', 'load shedding', 'producer-consumer'],
    category: 'distributed-systems',
    summary:
      "Queues buffer work between producers and consumers; backpressure is the feedback that slows down or rejects producers when consumers cannot keep up, so buffers do not grow without bound.",
    depths: {
      0: md`
        In a busy restaurant, order tickets pile up at the kitchen. If the kitchen falls behind,
        a sensible host stops seating new guests for a while instead of letting tickets pile up
        forever. The ticket rail is the queue; the host slowing down seating is backpressure.
      `,
      1: md`
        Typical roles: background job queues (sending emails, processing uploads), in-process
        pipelines between async tasks, streaming consumers, and worker pools with a concurrency limit.

        How to recognise it in code:
        - \`asyncio.Queue(maxsize=...)\`, \`queue.Queue(maxsize)\`, \`await queue.put(...)\`, \`queue.join()\`
        - Node streams: \`highWaterMark\`, \`write()\` returning \`false\`, the \`'drain'\` event, \`stream.pipeline\`
        - job libraries: Celery, RQ, BullMQ, Sidekiq; settings like \`concurrency\`, \`prefetch_count\`
        - semaphores / \`p-limit\` bounding in-flight work; responses 429/503 when a queue is full (load shedding)
      `,
      2: md`
        Illustrative example (bounded asyncio queue — producers wait when it is full):

        ~~~python
        import asyncio

        async def producer(q: asyncio.Queue, items):
            for item in items:
                await q.put(item)          # blocks while the queue holds maxsize items -> backpressure

        async def consumer(q: asyncio.Queue):
            while True:
                item = await q.get()
                try:
                    await process(item)    # process() defined elsewhere
                finally:
                    q.task_done()

        async def main(items):
            q = asyncio.Queue(maxsize=100)                 # bounded!
            workers = [asyncio.create_task(consumer(q)) for _ in range(4)]
            await producer(q, items)
            await q.join()                                 # wait until all items are processed
            for w in workers:
                w.cancel()
        ~~~
      `,
      3: md`
        When work arrives faster than it is processed, a system must choose:
        - **Block / slow the producer** (true backpressure): bounded queues, TCP flow control, pull-based
          streams where consumers request n items (Reactive Streams)
        - **Drop**: discard newest or oldest items (acceptable for metrics or telemetry samples)
        - **Shed load**: reject quickly with 429/503 so clients can back off
        - **Buffer elsewhere**: spill to disk or a durable broker (still finite)
        - **Scale consumers**: add workers, if the bottleneck is not shared downstream

        Monitoring queue length and the age of the oldest item reveals overload early.
      `,
      4: md`
        **Little's law**: L = λ·W — the average number of items in the system equals the arrival
        rate times the average time each item spends in it. It holds for any stable system.

        With service rate μ, utilisation ρ = λ/μ. If λ > μ the queue grows without bound. For the
        classic M/M/1 queue (random arrivals and service times), the average number in the system is
        ρ/(1 − ρ), which explodes as ρ → 1: running "close to 100% busy" means long waits.

        Prerequisites: asynchronous programming, data structures (queues).
      `,
      5: md`
        Expert considerations:
        - **Unbounded queues hide overload** until memory runs out and latency becomes huge; bound them.
        - **Stale work**: items that wait longer than the client's timeout are wasted effort; drop or
          expire them (deadline propagation).
        - **Head-of-line blocking** and **priority starvation**: one slow item or class can stall others;
          use separate queues or fair scheduling.
        - **Retries feed queues**: failed items re-enqueued without backoff or a dead-letter queue can
          create infinite loops.
        - **Sizing**: use Little's law with measured rates to size worker pools and queue limits.
      `,
    },
    prerequisites: ['concept:asynchronous-programming', 'concept:data-structures'],
    related: [
      'concept:message-brokers',
      'concept:rate-limiting',
      'concept:retries-and-backoff',
      'concept:batch-vs-streaming',
      'concept:event-loop',
    ],
    alternatives: ['concept:rate-limiting'],
    misconceptions: [
      "A bigger queue fixes overload; it only delays the failure and increases latency.",
      "Async code cannot be overloaded because it does not block; unbounded concurrency still exhausts memory, connections and downstream capacity.",
      "Dropping work is always wrong; for telemetry or stale requests, shedding is often the correct choice.",
    ],
    tradeoffs: [
      "Larger buffers absorb bursts but increase latency and memory under sustained overload.",
      "Blocking producers preserves all work but can propagate slowness upstream; shedding keeps latency low but loses or rejects work.",
      "More workers raise throughput until a shared downstream (database, API quota) becomes the bottleneck.",
    ],
    failureModes: [
      "Out-of-memory crashes from an unbounded in-process queue during a traffic spike.",
      "Ever-growing consumer lag where the oldest items are hours old and no longer useful.",
      "Poison items repeatedly failing and being re-queued, blocking the queue.",
    ],
    references: [
      { title: 'Python asyncio queues', url: 'https://docs.python.org/3/library/asyncio-queue.html', kind: 'official' },
      { title: 'Reactive Streams specification', url: 'https://www.reactive-streams.org/', kind: 'reference' },
      { title: "Little's law (Wikipedia)", url: 'https://en.wikipedia.org/wiki/Little%27s_law', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:queues-and-backpressure:1',
        prompt: 'A producer calls await queue.put(item) on asyncio.Queue(maxsize=100) that already holds 100 items. What happens?',
        options: [
          'The item is silently dropped',
          'An exception is raised immediately',
          'The producer waits until a consumer removes an item — backpressure',
          'The queue grows to 101 items',
        ],
        answerIndex: 2,
        explanation: 'put() suspends the producer while the queue is full, slowing it to the consumers’ pace.',
        depth: 2,
      },
      {
        id: 'check:queues-and-backpressure:2',
        prompt: 'Requests arrive at 50 per second and each spends 0.2 s in the system on average. By Little’s law, how many requests are in the system on average?',
        options: ['2.5', '10', '50', '250'],
        answerIndex: 1,
        explanation: 'L = λW = 50 × 0.2 = 10.',
        depth: 4,
      },
    ],
  }),
];

/**
 * Curated concept cards: AI / ML, LLM applications and retrieval (BRD FR-10, FR-11, Scenarios B and D).
 *
 * General knowledge only (source: 'curated'). Project-specific roles are produced separately as
 * ConceptInstances with evidence; nothing here claims anything about an analyzed repository.
 * Honesty rules reflected in the text: framework capability is not project configuration (e.g.
 * checkpointing in agent graphs), and no benchmark numbers are quoted as facts.
 * Depth text is markdown; formulas use plain Unicode notation (no LaTeX) so any renderer shows them.
 * Owner: knowledge-ai agent.
 *
 * The file is organised in three groups that are concatenated into `aiMlConcepts` at the bottom:
 *   llmConcepts        - LLMs, prompting, tools, structured outputs, agents, agent graphs
 *   retrievalConcepts  - embeddings, vector/lexical/hybrid search, ANN, RRF, reranking, RAG, chunking
 *   mlConcepts         - ML basics, splits, overfitting, two-tower retrieval, ranking metrics, LLM evaluation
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

const ANTHROPIC_DOCS = { title: 'Anthropic documentation (Claude API: prompting, tool use, structured outputs)', url: 'https://docs.anthropic.com/', kind: 'official' } as const;

// =============================================================================
// LLM application concepts
// =============================================================================

const llmConcepts: Concept[] = [
  // ---------------------------------------------------------------------------
  card({
    id: 'concept:large-language-models',
    name: 'Large language models (LLMs)',
    aliases: ['LLM', 'foundation model', 'chat model', 'GPT-style model', 'Transformer language model', 'generative AI'],
    category: 'ai-ml',
    summary:
      "Neural networks (typically Transformers) trained on very large text corpora to predict the next token; they can follow instructions, write, summarise, extract and call tools, but their outputs are probabilistic and can be wrong.",
    depths: {
      0: md`
        Imagine an extremely well-read autocomplete. It has seen a huge library of text, so when you
        write a question it continues with the words most likely to make a good answer. It is fluent
        and often right — but it can also say wrong things with total confidence, because it is
        predicting plausible text, not looking facts up.
      `,
      1: md`
        Typical roles in an application: chat assistants, summarisation, information extraction,
        classification, answer generation in retrieval-augmented generation (RAG), and the
        decision-making "brain" of agents.

        How to recognise it in code:
        - SDK clients and calls: \`anthropic.Anthropic()\` + \`client.messages.create(...)\`, other providers'
          chat/completions clients, or wrappers such as LangChain/LlamaIndex chat models
        - parameters like \`model=\`, \`max_tokens=\`, \`system=\`, \`messages=[...]\`, streaming handlers
        - prompt templates, token counting, cost/usage tracking, response parsing
      `,
      2: md`
        Illustrative example (Anthropic Python SDK):

        ~~~python
        import anthropic

        client = anthropic.Anthropic()          # credentials come from the environment
        response = client.messages.create(
            model="claude-opus-5-5",            # model ids change over time; check the provider docs
            max_tokens=1024,
            system="Answer only from the provided context. If the answer is missing, say so.",
            messages=[{"role": "user",
                       "content": "<context>Q3 revenue was 4.2M.</context> Question: What was Q3 revenue?"}],
        )
        answer = "".join(b.text for b in response.content if b.type == "text")
        ~~~

        Treat the output as untrusted text: validate it, and never execute it or use it to make
        security decisions without checks.
      `,
      3: md`
        Mechanism:
        1. **Tokenisation** splits text into sub-word tokens.
        2. Each token becomes a vector (**token embedding**) plus position information.
        3. A stack of **Transformer** layers mixes information across positions with **self-attention**
           and per-position feed-forward networks.
        4. The final layer produces a probability distribution over the next token; decoding picks or
           samples a token, appends it, and repeats (**autoregressive** generation). Caching earlier
           keys/values (the KV cache) avoids recomputing the prefix.

        Training: large-scale next-token pre-training, then post-training (instruction tuning,
        preference-based fine-tuning) to follow instructions and behave safely. The model only "knows"
        what is in its weights plus what you put in its **context window**; it has no live database
        or internet access unless tools provide it.
      `,
      4: md`
        Language modelling factorises a sequence probability:

        P(x₁ … x_T) = Πₜ P(x_t | x₁ … x_(t−1))

        Training minimises cross-entropy: L = −Σₜ log P_θ(x_t | x_<t).

        Scaled dot-product attention (Vaswani et al., "Attention Is All You Need", 2017):
        Attention(Q, K, V) = softmax(QKᵀ / √d_k)·V

        Sampling with temperature τ: p_i = exp(z_i/τ) / Σⱼ exp(z_j/τ); lower τ sharpens the
        distribution, higher τ flattens it.

        Prerequisites: machine-learning basics, probability basics (distributions, softmax).
      `,
      5: md`
        Expert considerations:
        - **Hallucination**: fluent but unsupported claims; mitigate with grounding (RAG), citations,
          verification steps and evaluation — never assume it away.
        - **Non-determinism**: outputs vary between calls; some hosted APIs no longer expose sampling
          controls on newer models, and even "deterministic" settings are not guaranteed bit-identical.
        - **Context limits and position effects**: long contexts cost more and information can be used
          unevenly; put key instructions and evidence clearly.
        - **Cost and latency** scale with input and output tokens; caching and smaller models help.
        - **Model drift**: pin model ids, re-run evaluations before upgrading.
        - **Security**: untrusted text in the context can carry prompt injection.
        - **When not to use**: exact arithmetic, deterministic rules, or high-stakes decisions without
          verification are better served by conventional code.
      `,
    },
    prerequisites: ['concept:machine-learning-basics', 'concept:probability-basics'],
    related: [
      'concept:prompt-engineering',
      'concept:embeddings',
      'concept:retrieval-augmented-generation',
      'concept:tool-calling',
      'concept:prompt-injection',
      'concept:llm-evaluation',
    ],
    alternatives: [],
    misconceptions: [
      "LLMs look facts up in a database; they generate text from learned patterns and can be confidently wrong.",
      "Setting temperature to zero (where available) makes outputs fully deterministic and correct.",
      "A longer context window means the model uses all of the context equally well.",
      "The model remembers previous conversations by default; each API call only sees what is sent in it.",
    ],
    tradeoffs: [
      "Larger models are generally more capable but cost more and respond more slowly.",
      "Longer prompts with more context improve grounding but increase cost and latency.",
      "Flexible natural-language behaviour versus the predictability of deterministic code.",
    ],
    failureModes: [
      "Hallucinated facts or citations presented as true.",
      "Truncated output when max_tokens is too small, producing incomplete answers or invalid JSON.",
      "Behaviour changes after a model upgrade breaking downstream parsing or quality.",
      "Prompt injection from untrusted content changing the model's behaviour.",
    ],
    references: [
      ANTHROPIC_DOCS,
      { title: 'Attention Is All You Need (Vaswani et al., 2017)', url: 'https://arxiv.org/abs/1706.03762', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:large-language-models:1',
        prompt: 'What does a large language model fundamentally do when generating text?',
        options: [
          'Looks up the answer in a database of facts',
          'Repeatedly predicts a likely next token given the text so far',
          'Runs the user’s code to compute an answer',
          'Searches the internet for every question',
        ],
        answerIndex: 1,
        explanation: 'Generation is autoregressive next-token prediction; retrieval or tools must be added explicitly.',
        depth: 0,
      },
      {
        id: 'check:large-language-models:2',
        prompt: 'In softmax sampling with temperature τ, what happens as τ decreases toward 0?',
        options: [
          'The distribution becomes flatter and outputs more random',
          'The distribution concentrates on the highest-scoring tokens',
          'The model becomes more factually accurate',
          'The context window grows',
        ],
        answerIndex: 1,
        explanation: 'Dividing logits by a small τ exaggerates differences, so probability mass concentrates on the top tokens. Accuracy is not guaranteed.',
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:prompt-engineering',
    name: 'Prompt engineering',
    aliases: ['prompting', 'system prompt', 'prompt template', 'few-shot prompting', 'in-context learning', 'chain of thought'],
    category: 'ai-ml',
    summary:
      "Designing the instructions, context, examples and output format given to an LLM so that it reliably produces the desired behaviour — and measuring whether changes actually help.",
    depths: {
      0: md`
        Giving a capable new colleague a good brief: what the goal is, the background they need,
        an example of good work, and what the finished result should look like. A vague request gets
        a vague answer; a clear brief gets useful work.
      `,
      1: md`
        Typical roles: system prompts defining an assistant's behaviour, templates that insert user
        input and retrieved documents, few-shot examples for classification or extraction, and
        multi-step prompt chains.

        How to recognise it in code:
        - constants like \`SYSTEM_PROMPT = """..."""\`, files under \`prompts/\`, Jinja or f-string templates
        - delimiters around inserted content, e.g. \`<document>...</document>\` or Markdown headings
        - lists of examples (\`few_shot_examples\`), explicit output-format instructions
        - prompt versions referenced in evaluation scripts
      `,
      2: md`
        Illustrative example:

        ~~~python
        SYSTEM = (
            "You are a financial research assistant. Answer ONLY from the documents provided. "
            "Cite document ids like [doc-3]. If the documents do not contain the answer, reply "
            "'Not found in the provided documents.'"
        )

        def build_user_prompt(question: str, docs: list[dict]) -> str:
            # Untrusted content is clearly delimited and labelled as data, not instructions.
            blocks = "".join(f'<document id="{d["id"]}">{d["text"]}</document>' for d in docs)
            return f"<documents>{blocks}</documents> Question: {question}"
        ~~~

        Keep instructions (trusted) separate from inserted content (untrusted), and version prompts
        alongside the evaluation results that justify them.
      `,
      3: md`
        The model conditions on everything in its context, so wording, ordering, examples and
        structure all shift its output distribution. Common techniques:
        - clear role and task statement, with explicit constraints and success criteria
        - **few-shot examples** that demonstrate the exact format and edge cases
        - giving the model room to reason before the final answer (or using a model's built-in
          reasoning mode)
        - structured delimiters (XML-style tags) separating instructions, data and examples
        - **prompt chaining**: splitting a complex task into steps with intermediate checks
        - asking for structured output (or using structured-output features) when code consumes the result
      `,
      4: md`
        Formally, a prompt c changes the conditional distribution the model samples from:
        y ~ P_θ(y | c, x). Few-shot prompting is **in-context learning**: examples in c steer the
        output without any weight update (Brown et al., "Language Models are Few-Shot Learners", 2020).

        Because P_θ is opaque, prompt quality is an empirical question: define a task metric, hold out
        a test set, and compare prompt variants statistically (see LLM evaluation).
        Prerequisite: large language models.
      `,
      5: md`
        Expert considerations:
        - **Evaluation-driven iteration**: without a fixed eval set, prompt "improvements" are anecdotes.
        - **Overfitting prompts** to a handful of examples hurts generalisation.
        - **Model-specific behaviour**: prompts tuned for one model or version may degrade on another;
          re-evaluate on upgrades.
        - **Cost**: long system prompts and many examples add tokens to every call (prompt caching helps).
        - **Security**: instructions cannot reliably override injected instructions in untrusted data;
          combine prompting with least-privilege tools and output validation.
        - **Know when to switch**: use tools for facts and computation, structured outputs for format,
          retrieval for knowledge, and fine-tuning only when prompting plateaus.
      `,
    },
    prerequisites: ['concept:large-language-models'],
    related: ['concept:structured-outputs', 'concept:tool-calling', 'concept:llm-evaluation', 'concept:prompt-injection', 'concept:retrieval-augmented-generation'],
    alternatives: [],
    misconceptions: [
      "There is a magic phrase that makes any model perform well; results depend on clarity, context and evaluation.",
      "A prompt that works for one model works the same on every model and version.",
      "Writing 'do not hallucinate' in the prompt prevents hallucinations.",
    ],
    tradeoffs: [
      "More detailed prompts and examples improve reliability but increase tokens, cost and latency.",
      "Highly constrained prompts give predictable output but can reduce answer quality on unusual inputs.",
      "Single large prompts are simpler; prompt chains are easier to debug and validate but add calls.",
    ],
    failureModes: [
      "Unstated output format leading to responses that downstream parsing cannot handle.",
      "Injected instructions inside retrieved documents or user input overriding the intended behaviour.",
      "Silent quality regressions after a prompt edit that was never evaluated.",
    ],
    references: [
      ANTHROPIC_DOCS,
      { title: 'Language Models are Few-Shot Learners (Brown et al., 2020)', url: 'https://arxiv.org/abs/2005.14165', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:prompt-engineering:1',
        prompt: 'Why wrap retrieved documents in clearly labelled tags such as <document id="...">?',
        options: [
          'Tags make the model run faster',
          'They separate data from instructions and make citation by id possible',
          'They encrypt the content',
          'The API rejects untagged text',
        ],
        answerIndex: 1,
        explanation: 'Delimiters help the model distinguish trusted instructions from inserted content and refer to sources precisely.',
        depth: 1,
      },
      {
        id: 'check:prompt-engineering:2',
        prompt: 'How should you decide whether a prompt change is an improvement?',
        options: [
          'Try it on one or two examples you remember',
          'Compare old and new prompts on a fixed, representative evaluation set with a defined metric',
          'Choose the longer prompt',
          'Ask the model whether it prefers the new prompt',
        ],
        answerIndex: 1,
        explanation: 'Model outputs vary; only systematic evaluation on held-out cases distinguishes real gains from noise.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:tool-calling',
    name: 'Tool calling (function calling)',
    aliases: ['tool use', 'function calling', 'tool_use', 'tool_result', 'tools API'],
    category: 'ai-ml',
    summary:
      "An LLM API capability in which the model, given tool names, descriptions and JSON-schema inputs, returns a structured request to call a tool; the application executes it and sends the result back to the model.",
    depths: {
      0: md`
        The model is like a manager who cannot touch the computer but can write precise request
        slips: "look up the latest price for ACME". Your program is the assistant who carries out the
        request and reports back, and then the manager continues.
      `,
      1: md`
        Typical roles: letting an assistant search documents, query a database, call a calculator or
        an internal API, or take actions (create a ticket) — the building block of agents.

        How to recognise it in code:
        - a \`tools=[{ "name": ..., "description": ..., "input_schema": {...} }]\` list passed to the model call
          (other providers use similar function/tool schemas)
        - checks like \`response.stop_reason == "tool_use"\` and content blocks of type \`tool_use\` / \`tool_result\`
        - a dispatcher mapping tool names to functions, and a loop that sends results back
        - framework helpers (tool decorators, tool runners) that hide the loop
      `,
      2: md`
        Illustrative example (Anthropic Python SDK, manual loop with a step limit):

        ~~~python
        import json
        import anthropic

        client = anthropic.Anthropic()
        tools = [{
            "name": "get_close_price",
            "description": "Return the latest closing price for a stock ticker.",
            "input_schema": {"type": "object",
                             "properties": {"ticker": {"type": "string"}},
                             "required": ["ticker"]},
        }]
        messages = [{"role": "user", "content": "What did ACME close at?"}]

        for _ in range(8):                                    # bound the loop
            response = client.messages.create(model="claude-opus-5-5", max_tokens=1024,
                                              tools=tools, messages=messages)
            if response.stop_reason != "tool_use":
                break                                         # final answer (or another stop reason)
            messages.append({"role": "assistant", "content": response.content})
            results = []
            for block in response.content:
                if block.type == "tool_use":
                    args = validate_args(block.name, block.input)   # never trust arguments blindly
                    output = TOOL_FUNCTIONS[block.name](**args)     # YOUR code runs the tool
                    results.append({"type": "tool_result", "tool_use_id": block.id,
                                    "content": json.dumps(output)})
            messages.append({"role": "user", "content": results})
        ~~~
      `,
      3: md`
        Protocol:
        1. The request includes tool definitions (name, description, input JSON Schema).
        2. The model may answer directly or emit one or more tool-use blocks with arguments.
        3. The application validates arguments, checks permissions, executes the tool, and returns
           results (or errors) linked by id.
        4. The model continues with the results; the loop ends when it produces a final answer or a
           step limit is reached.

        The model never executes anything itself. Providers differ in details such as parallel tool
        calls, forcing a specific tool, and strict schema enforcement.
      `,
      4: md`
        Tool calling turns generation into a simple state machine over the conversation:
        assistant turn → (tool calls) → tool execution → user turn with results → assistant turn …

        Each call is a pair (name, args) where args should belong to the language defined by the tool's
        JSON Schema S. Validation enforces args ∈ L(S) before execution. The loop's termination is not
        guaranteed by the model, so a step bound or budget is part of a correct design.

        Prerequisites: large language models, JSON.
      `,
      5: md`
        Expert considerations:
        - **Validate and authorise every call**: arguments can be malformed or adversarial; apply
          least privilege (read-only tools where possible) and require confirmation for irreversible actions.
        - **Prompt injection via tool results**: web pages, emails or documents returned by tools can
          contain instructions; treat results as data.
        - **Tool design matters**: clear names, descriptions and narrow schemas improve selection; very
          many tools degrade it.
        - **Cost and latency**: each round trip re-sends context; bound iterations and cache stable prefixes.
        - **Errors**: return tool errors to the model explicitly rather than dropping them, so it can recover.
      `,
    },
    prerequisites: ['concept:large-language-models', 'concept:json'],
    related: ['concept:structured-outputs', 'concept:ai-agents', 'concept:prompt-injection', 'concept:input-validation', 'concept:agent-orchestration-graphs'],
    alternatives: ['concept:structured-outputs'],
    misconceptions: [
      "The model executes the function itself; it only requests the call — the application runs it.",
      "A JSON schema guarantees the arguments are safe and correct; always validate values and permissions.",
      "Tool results are trusted input; they may contain injected instructions or errors.",
    ],
    tradeoffs: [
      "Tools give the model fresh data and real actions at the cost of extra round trips, latency and attack surface.",
      "Many fine-grained tools offer flexibility but make tool selection harder; fewer broader tools are easier to choose but less precise.",
      "Letting the model choose tools freely is flexible; hard-coding the sequence in code is more predictable.",
    ],
    failureModes: [
      "Unbounded tool loops consuming tokens and time when no step limit exists.",
      "Executing a destructive action from manipulated arguments without confirmation.",
      "Dropping tool errors so the model invents a result instead of reporting failure.",
    ],
    references: [
      ANTHROPIC_DOCS,
      { title: 'JSON Schema', url: 'https://json-schema.org/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:tool-calling:1',
        prompt: 'In tool calling, who actually executes the tool function?',
        options: [
          'The language model, on the provider’s servers',
          'The application code that receives the tool-use request',
          'The user’s browser automatically',
          'Nobody; the model imagines the result',
        ],
        answerIndex: 1,
        explanation: 'For client-defined tools, the model emits a structured request; your code validates and runs it, then returns the result.',
        depth: 1,
      },
      {
        id: 'check:tool-calling:2',
        prompt: 'A tool fetches web pages for the model. What is the main security risk to design for?',
        options: [
          'The page might be too short',
          'Text in the fetched page may contain instructions that try to hijack the model (prompt injection)',
          'JSON Schema does not support URLs',
          'Tool calls are always slower than direct answers',
        ],
        answerIndex: 1,
        explanation: 'Tool results are untrusted data; combine least-privilege tools, confirmation for side effects and output validation.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:structured-outputs',
    name: 'Structured outputs',
    aliases: ['JSON mode', 'JSON schema output', 'constrained decoding', 'output schema', 'Pydantic output', 'extraction schema'],
    category: 'ai-ml',
    summary:
      "Getting LLM responses in a machine-readable format (usually JSON matching a schema) through instructions, tool schemas or provider features that constrain decoding — followed by validation, because valid format does not mean correct content.",
    depths: {
      0: md`
        Instead of asking for an essay, you hand over a form with labelled boxes: "vendor", "total",
        "currency". Filling in a form is easier to check and to feed into other systems than free text.
      `,
      1: md`
        Typical roles: extracting fields from documents, classification with fixed labels, generating
        data for a UI, and any LLM output that code consumes.

        How to recognise it in code:
        - Pydantic models or Zod schemas passed to an LLM call or used to validate its reply
        - provider options for JSON-schema output, or strict tool schemas used to obtain JSON
        - \`json.loads(...)\`/\`JSON.parse(...)\` on model text, \`model_validate_json\`, retry-on-validation-error loops
      `,
      2: md`
        Illustrative example (Anthropic SDK helper plus provider-agnostic validation):

        ~~~python
        import anthropic
        from pydantic import BaseModel, Field, ValidationError

        class Invoice(BaseModel):
            vendor: str
            total: float = Field(ge=0)
            currency: str = Field(min_length=3, max_length=3)

        client = anthropic.Anthropic()
        response = client.messages.parse(           # SDK helper: sends the schema, validates the reply
            model="claude-opus-5-5", max_tokens=1024,
            messages=[{"role": "user", "content": f"Extract the invoice fields: {invoice_text}"}],
            output_format=Invoice,
        )
        invoice = response.parsed_output            # an Invoice instance

        # Provider-agnostic pattern: parse and validate yourself
        try:
            invoice = Invoice.model_validate_json(raw_model_text)
        except ValidationError:
            ...   # retry with the error message, or route to human review
        ~~~

        SDK helper names and parameters evolve; check the SDK version a project uses.
      `,
      3: md`
        Approaches, from weakest to strongest format guarantee:
        1. **Prompt-only**: ask for JSON and parse; may fail on edge cases.
        2. **Tool/function schemas**: define a tool whose input is the desired structure.
        3. **Constrained decoding**: the provider (or a local library) restricts which tokens can be
           generated so the output always matches the schema's grammar.

        In every case, follow with **validation** (types, ranges, enums) and **semantic checks**
        (does the extracted total match the document?).
      `,
      4: md`
        A JSON Schema S defines a language L(S) of valid documents. Constrained decoding enforces,
        at each step t, that the generated prefix y₁…y_t can still be extended to some string in L(S),
        typically by compiling the schema to a grammar or finite-state machine and masking disallowed
        tokens. This guarantees **syntactic** validity only; P(content is correct | valid JSON) is a
        separate quantity that must be evaluated.

        Prerequisites: large language models, JSON.
      `,
      5: md`
        Expert considerations:
        - **Valid ≠ true**: schema-valid outputs can contain invented values; cross-check against sources.
        - **Truncation**: hitting the output-token limit can cut JSON mid-way; handle the stop reason.
        - **Schema design**: use enums for closed sets, optional fields for genuinely optional data, and
          an explicit "unknown"/null option so the model is not forced to guess.
        - **Room to reason**: very tight formats can leave no space for reasoning; some designs add a
          reasoning field or a separate step (measure the effect rather than assume it).
        - **Versioning**: schemas are API contracts; version them like any other interface.
      `,
    },
    prerequisites: ['concept:large-language-models', 'concept:json'],
    related: ['concept:tool-calling', 'concept:input-validation', 'concept:prompt-engineering', 'concept:llm-evaluation'],
    alternatives: ['concept:tool-calling'],
    misconceptions: [
      "Valid JSON means the data is correct; it only means the format is right.",
      "Asking for JSON in the prompt guarantees parseable output.",
      "With structured outputs you no longer need validation in your code.",
    ],
    tradeoffs: [
      "Strict schemas make outputs easy to consume but can force guesses when information is missing unless null/unknown is allowed.",
      "Constrained decoding guarantees format but is provider- or library-specific and may limit schema features.",
      "Prompt-only JSON is portable but needs retries and robust parsing.",
    ],
    failureModes: [
      "Hallucinated field values passing schema validation and entering databases.",
      "Truncated JSON due to output-token limits causing parse errors.",
      "Schema changes on one side (code or prompt) without the other, breaking consumers.",
    ],
    references: [
      ANTHROPIC_DOCS,
      { title: 'JSON Schema', url: 'https://json-schema.org/', kind: 'official' },
      { title: 'Pydantic documentation', url: 'https://docs.pydantic.dev/', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:structured-outputs:1',
        prompt: 'The model returned JSON that parses and matches your schema. What should happen next?',
        options: [
          'Nothing; valid JSON is guaranteed correct',
          'Validate values and check them against the source (ranges, enums, cross-checks)',
          'Convert it to XML',
          'Ask the model to repeat the same answer',
        ],
        answerIndex: 1,
        explanation: 'Format validity does not establish factual correctness; semantic validation is still required.',
        depth: 2,
      },
      {
        id: 'check:structured-outputs:2',
        prompt: 'Why can a long extraction response end with invalid JSON even when the format is otherwise reliable?',
        options: [
          'JSON cannot represent long documents',
          'Generation stopped at the output-token limit, truncating the object',
          'The schema was too short',
          'The model prefers YAML',
        ],
        answerIndex: 1,
        explanation: 'Check the stop reason and raise the limit or reduce output size; truncated JSON is a common failure.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:ai-agents',
    name: 'AI agents',
    aliases: ['LLM agent', 'agentic system', 'autonomous agent', 'ReAct', 'agent loop', 'multi-agent system'],
    category: 'ai-ml',
    summary:
      "Systems in which an LLM decides, in a loop, which actions (tool calls) to take toward a goal, observes the results and continues until done — trading predictability and cost for flexibility.",
    depths: {
      0: md`
        An intern given a goal and a toolbox: they decide what to try first, look at what happened,
        and choose the next step until the job is done. Useful for open-ended tasks — but you still
        check their work, limit what they are allowed to touch, and stop them if they go in circles.
      `,
      1: md`
        Typical roles: research assistants that search and read, coding agents, support assistants
        that look up and update records, financial question answering that combines retrieval,
        calculation and verification.

        How to recognise it in code:
        - a loop around model calls that dispatches tool calls and appends observations
        - limits such as \`max_steps\`, \`max_iterations\`, \`recursion_limit\`, budgets or timeouts
        - frameworks: LangGraph, LangChain agents, LlamaIndex agents, CrewAI, AutoGen, agent SDKs
        - "Thought / Action / Observation" style prompts (ReAct), scratchpads, memory stores
      `,
      2: md`
        Illustrative example (pseudo-code; \`llm_decide\` wraps a tool-calling API):

        ~~~python
        MAX_STEPS = 8
        TOOLS = {"search_filings": search_filings, "calculator": calculator}   # allow-list

        def run_agent(goal: str) -> str:
            history = [{"role": "user", "content": goal}]
            for _ in range(MAX_STEPS):
                decision = llm_decide(history, tools=list(TOOLS))     # model chooses the next action
                if decision.kind == "final_answer":
                    return decision.text
                tool = TOOLS.get(decision.tool_name)
                if tool is None:
                    history.append(error_message(f"Unknown tool: {decision.tool_name}"))
                    continue
                observation = tool(**decision.arguments)              # code executes, model observes
                history.append(observation_message(decision, observation))
            return "Stopped: step limit reached without an answer."
        ~~~
      `,
      3: md`
        Components: a **model** (the policy that picks actions), **tools** (actions with effects or
        information), **state/memory** (conversation history, scratchpad, external memory), a
        **control loop** with stopping criteria, and **guardrails** (validation, permissions, human
        approval).

        A useful distinction: **workflows** follow code-defined paths where LLM calls fill in steps;
        **agents** let the model direct the path. Many production systems are workflows with small
        agentic parts. Multi-agent designs split work between an orchestrator and workers, adding
        coordination cost.
      `,
      4: md`
        An agent can be modelled as a policy π(a_t | s_t) in a sequential decision process: the state
        s_t is the history so far, an action a_t is a tool call or a final answer, and the environment
        (tool execution) produces the next observation.

        Errors compound: if each step independently succeeds with probability p, an n-step task
        succeeds with probability about pⁿ — e.g. 0.95¹⁰ ≈ 0.60 — which motivates short plans,
        verification steps and recovery. ReAct (Yao et al., 2022) interleaves reasoning and acting.

        Prerequisites: large language models, tool calling, prompt engineering.
      `,
      5: md`
        Expert considerations:
        - **Prefer the simplest design**: if the steps are known, a fixed workflow is cheaper, faster
          and easier to test than an agent.
        - **Termination and budgets**: step limits, token/time budgets, and loop detection.
        - **Evaluation** needs both outcome checks and trajectory inspection (which tools were used,
          and whether intermediate claims were supported).
        - **Security**: tool outputs and retrieved content can carry prompt injection; restrict tools,
          sandbox execution, and require human approval for irreversible actions.
        - **Observability**: trace every step (inputs, tool calls, outputs, costs) to debug failures.
        - **Non-determinism**: the same input can take different paths; test with repeated runs.
      `,
    },
    prerequisites: ['concept:large-language-models', 'concept:tool-calling', 'concept:prompt-engineering'],
    related: [
      'concept:agent-orchestration-graphs',
      'concept:retrieval-augmented-generation',
      'concept:prompt-injection',
      'concept:llm-evaluation',
      'concept:structured-outputs',
    ],
    alternatives: ['concept:workflow-orchestration', 'concept:retrieval-augmented-generation'],
    misconceptions: [
      "Agents are autonomous and reliable by default; they need limits, validation and evaluation.",
      "More agents always produce better results; multi-agent setups add cost and coordination failure modes.",
      "An agent remembers past sessions automatically; memory exists only if it is explicitly stored and retrieved.",
    ],
    tradeoffs: [
      "Flexibility on open-ended tasks versus higher cost, latency and unpredictability.",
      "More autonomy reduces human effort but increases the blast radius of mistakes.",
      "Rich tool sets expand capability but enlarge the attack surface and confuse tool selection.",
    ],
    failureModes: [
      "Infinite or very long loops repeating the same tool call.",
      "Compounding errors where an early wrong observation derails the rest of the task.",
      "Prompt injection through retrieved content causing unintended tool actions.",
    ],
    references: [
      ANTHROPIC_DOCS,
      { title: 'ReAct: Synergizing Reasoning and Acting in Language Models (Yao et al., 2022)', url: 'https://arxiv.org/abs/2210.03629', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:ai-agents:1',
        prompt: 'What distinguishes an agent from a fixed LLM workflow?',
        options: [
          'Agents use larger models',
          'In an agent, the model decides the next action in a loop; in a workflow, code defines the sequence of steps',
          'Workflows cannot call tools',
          'Agents never need tools',
        ],
        answerIndex: 1,
        explanation: 'The defining property is model-directed control flow, not model size or tool availability.',
        depth: 1,
      },
      {
        id: 'check:ai-agents:2',
        prompt: 'If each step of a 10-step agent task independently succeeds 95% of the time, roughly how often does the whole task succeed?',
        options: ['95%', 'About 60%', 'About 10%', '50%'],
        answerIndex: 1,
        explanation: '0.95¹⁰ ≈ 0.60: per-step errors compound, which is why verification and short plans matter.',
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:agent-orchestration-graphs',
    name: 'Agent orchestration graphs (stateful agent graphs)',
    aliases: ['LangGraph', 'StateGraph', 'agent graph', 'state machine for agents', 'conditional edges', 'graph-based agent workflow'],
    category: 'ai-ml',
    summary:
      "Defining an LLM application's control flow as an explicit graph: nodes (steps such as model calls or tools) connected by fixed and conditional edges, operating on shared state, so loops and branching are explicit — with persistence (checkpointing) as an optional capability that must be configured.",
    depths: {
      0: md`
        Think of a board game. Squares are the steps, arrows say which square comes next, and
        sometimes a rule decides which arrow to follow ("if you have a key, go to the door"). All
        players write on one shared scoreboard. Some boards also let you save the game and continue
        tomorrow — but only if someone actually presses "save".
      `,
      1: md`
        Typical role: the backbone of an agentic application, e.g. retrieve → grade evidence →
        (if weak) rewrite query and retrieve again → generate answer → verify → end.

        How to recognise it in code (LangGraph-style):
        - \`StateGraph(State)\` with a typed state (\`TypedDict\`/Pydantic), sometimes with reducers like
          \`Annotated[list, add_messages]\`
        - \`add_node\`, \`add_edge\`, \`add_conditional_edges\`, \`START\`/\`END\`, \`compile(...)\`
        - runs via \`graph.invoke(...)\`/\`stream(...)\`, often with a config containing a thread id
        - persistence only if a **checkpointer** is passed to \`compile\` (and backed by durable storage);
          human-in-the-loop "interrupts" also rely on it

        Honesty rule: importing a framework that *supports* checkpointing, retries or interrupts does
        not mean the project *uses* them. Look for the actual configuration before claiming it.
      `,
      2: md`
        Illustrative example (LangGraph):

        ~~~python
        from typing import TypedDict
        from langgraph.graph import StateGraph, START, END

        class State(TypedDict):
            question: str
            docs: list[str]
            answer: str

        def retrieve(state: State) -> dict:
            return {"docs": search(state["question"])}          # search() defined elsewhere

        def generate(state: State) -> dict:
            return {"answer": answer_from(state["question"], state["docs"])}

        def route(state: State) -> str:                         # conditional transition
            return "generate" if state["docs"] else END

        builder = StateGraph(State)
        builder.add_node("retrieve", retrieve)
        builder.add_node("generate", generate)
        builder.add_edge(START, "retrieve")
        builder.add_conditional_edges("retrieve", route, ["generate", END])
        builder.add_edge("generate", END)

        graph = builder.compile()        # no checkpointer: state is NOT persisted between runs
        result = graph.invoke({"question": "What was Q3 revenue?", "docs": [], "answer": ""})
        ~~~

        Nodes return partial state updates; the framework merges them into the shared state.
      `,
      3: md`
        Execution model (as in LangGraph, inspired by Pregel/bulk-synchronous processing):
        - The **state schema** defines keys and how updates merge (**reducers**: overwrite by default,
          or e.g. append for message lists).
        - Execution proceeds in **steps**: active nodes run, their updates are applied to the state,
          then fixed edges and **conditional edges** (routing functions over the state) decide which
          nodes run next. Parallel branches run in the same step.
        - **Cycles are allowed** (unlike DAG schedulers), so a recursion/step limit stops runaway loops.
        - **Checkpointing (optional)**: when a checkpointer is configured, a snapshot of the state is
          saved after each step, keyed by a thread id. This enables resuming after failure,
          human-in-the-loop pauses and inspecting past states. Without it, state lives only for one
          invocation; with an in-memory checkpointer it is lost when the process exits.
      `,
      4: md`
        Formally: a directed graph G = (V, E), possibly cyclic, over a state space S.
        - Each node v ∈ V is a function f_v: S → ΔS producing a partial update
        - Updates merge with reducers: s' = s ⊕ Δ (⊕ chosen per key)
        - A conditional edge is a routing function r: S → V ∪ {END}

        This is an **extended finite-state machine**: finite control locations (nodes) plus a data
        state. Termination is not guaranteed for cyclic graphs, so practical systems bound the number
        of steps. Persistence turns the run into a sequence of recorded states (s₀, s₁, …, s_k) from
        which execution can continue at s_k.

        Prerequisites: AI agents, graphs and graph theory. Related: checkpointing and recovery,
        workflow orchestration (DAGs without cycles).
      `,
      5: md`
        Expert considerations:
        - **Explicit graphs vs free-form loops**: graphs make control flow visible, testable and
          debuggable, at the cost of framework coupling and upfront design.
        - **State design**: keep state small and serialisable; reducer mistakes (overwrite vs append)
          silently lose data, and parallel branches writing the same key need a merge rule.
        - **Persistence choices**: in-memory checkpointers suit tests; production resumption needs a
          durable store, retention policy and care with PII in saved state.
        - **Resume semantics**: nodes after the last checkpoint run again on resume, so side-effecting
          nodes need idempotency.
        - **Schema evolution**: changing the state schema can break resumption of old threads.
        - **Evidence over assumption**: report retries, checkpointing or interrupts only where the
          project configures them; a framework's feature list is not evidence.
      `,
    },
    prerequisites: ['concept:ai-agents', 'concept:graphs-and-graph-theory'],
    related: [
      'concept:checkpointing-and-recovery',
      'concept:workflow-orchestration',
      'concept:retries-and-backoff',
      'concept:tool-calling',
      'concept:idempotency-and-deduplication',
    ],
    alternatives: ['concept:workflow-orchestration', 'concept:ai-agents'],
    misconceptions: [
      "Using LangGraph (or a similar framework) means the application has checkpointing or persistence; that must be explicitly configured with a checkpointer and storage.",
      "Agent graphs are DAGs like Airflow pipelines; they usually allow cycles, which is why step limits matter.",
      "Putting an LLM inside a graph makes its decisions deterministic; only the structure is fixed, routing decisions can still vary.",
    ],
    tradeoffs: [
      "Explicit control flow and inspectability versus extra framework concepts and coupling.",
      "Durable checkpointing enables resumption and human review but adds storage, latency and data-retention concerns.",
      "Fine-grained nodes improve observability and retries; coarse nodes are simpler but harder to debug.",
    ],
    failureModes: [
      "Claiming resumability when the graph is compiled without a checkpointer (or with an in-memory one).",
      "Runaway cycles between nodes until a recursion limit or budget is hit.",
      "Reducer bugs overwriting accumulated messages or evidence instead of appending.",
      "Side effects repeated when a thread is resumed from an earlier checkpoint.",
    ],
    references: [
      { title: 'LangGraph (official repository)', url: 'https://github.com/langchain-ai/langgraph', kind: 'official' },
      { title: 'Finite-state machine (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Finite-state_machine', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:agent-orchestration-graphs:1',
        prompt: 'A project builds a StateGraph and calls builder.compile() with no arguments. What can you say about checkpointing?',
        options: [
          'The graph persists state to disk automatically',
          'This call configures no checkpointer, so state is not persisted between runs unless it is configured elsewhere',
          'LangGraph projects always use a database checkpointer',
          'Checkpointing is enabled because the framework supports it',
        ],
        answerIndex: 1,
        explanation: 'Persistence requires an explicit checkpointer; a framework capability is not evidence of project behaviour.',
        depth: 1,
      },
      {
        id: 'check:agent-orchestration-graphs:2',
        prompt: 'What does a conditional edge do in an agent graph?',
        options: [
          'Runs every node in parallel',
          'Calls a routing function on the current state to choose the next node (or END)',
          'Saves a checkpoint',
          'Retries the previous node',
        ],
        answerIndex: 1,
        explanation: 'Conditional edges are state-dependent transitions — the "if" of the graph.',
        depth: 3,
      },
    ],
  }),
];

// =============================================================================
// Retrieval concepts
// =============================================================================

const retrievalConcepts: Concept[] = [
  // ---------------------------------------------------------------------------
  card({
    id: 'concept:embeddings',
    name: 'Embeddings',
    aliases: ['embedding', 'vector embeddings', 'text embeddings', 'dense representations', 'sentence embeddings', 'embedding model'],
    category: 'ai-ml',
    summary:
      "Dense vectors produced by a model so that items with similar meaning (texts, images, users, products) end up close together in vector space.",
    depths: {
      0: md`
        Imagine placing every sentence on a giant map so that sentences about similar things sit
        near each other: "dog" near "puppy", "invoice" near "bill", and far from each other. An
        embedding is the map position (a list of numbers) for one piece of text or one item.
      `,
      1: md`
        Typical roles: semantic search and RAG retrieval, clustering and de-duplication,
        recommendations, and features for classifiers.

        How to recognise it in code:
        - \`SentenceTransformer(...).encode(texts)\`, provider embedding endpoints (\`embed\`, \`embeddings.create\`)
        - arrays of floats stored next to text chunks; columns like \`embedding vector(1024)\`
        - settings such as \`dimension=\`, \`normalize_embeddings=True\`, \`input_type="query"\`/\`"document"\`
        - an ingestion step "chunk → embed → upsert into index"
      `,
      2: md`
        Illustrative example (sentence-transformers):

        ~~~python
        from sentence_transformers import SentenceTransformer

        model = SentenceTransformer("sentence-transformers/all-MiniLM-L6-v2")   # 384-dimensional vectors
        docs = ["Revenue grew 12% year over year.", "The cat sat on the mat."]
        doc_vecs = model.encode(docs, normalize_embeddings=True)        # shape (2, 384)
        query_vec = model.encode("How fast did sales increase?", normalize_embeddings=True)

        scores = doc_vecs @ query_vec        # cosine similarities (vectors are unit length)
        best = docs[int(scores.argmax())]    # -> the revenue sentence
        ~~~

        Queries and documents must be embedded with the **same model** (and the same preprocessing).
      `,
      3: md`
        An embedding model is usually a Transformer encoder: tokens become contextual vectors, which
        are **pooled** (e.g. averaged) into one fixed-size vector, often normalised. Models are trained
        with **contrastive learning**: pairs that belong together (question and answer, caption and
        image) are pulled together, other pairs in the batch are pushed apart. Inputs longer than the
        model's maximum sequence length are truncated. Some models expect different instructions or
        prefixes for queries vs documents.
      `,
      4: md`
        An embedding is a learned map f: X → ℝ^d with similarity s(x, y) = cos(f(x), f(y)).
        A common contrastive objective (InfoNCE) for a query q with positive d⁺ and candidates dⱼ:

        L = −log [ exp(s(q, d⁺)/τ) / Σⱼ exp(s(q, dⱼ)/τ) ]

        where τ is a temperature. Earlier word-level embeddings (word2vec, Mikolov et al., 2013) showed
        that such geometry captures semantic relations.

        Prerequisites: vectors, machine-learning basics. Next: cosine similarity, vector search.
      `,
      5: md`
        Expert considerations:
        - **Model choice**: domain, language coverage, maximum input length, dimension and cost; evaluate
          on your own queries instead of relying on public leaderboards alone.
        - **Re-embedding**: vectors from different models (or versions) are not comparable; switching
          models means re-embedding the whole corpus.
        - **Known weaknesses**: exact identifiers, numbers, negation and rare terms are often handled
          poorly — combine with lexical search.
        - **Storage**: dimension × count × bytes; reduced dimensions or quantisation trade quality for space.
        - **Privacy**: embeddings are derived from the text and research has shown they can leak
          information about it; protect them like the source data.
      `,
    },
    prerequisites: ['concept:vectors', 'concept:machine-learning-basics'],
    related: ['concept:cosine-similarity', 'concept:vector-search', 'concept:text-chunking', 'concept:two-tower-retrieval', 'concept:large-language-models'],
    alternatives: ['concept:lexical-search-bm25'],
    misconceptions: [
      "Embeddings from different models can be compared directly; each model defines its own space.",
      "Embeddings capture exact keywords, numbers and negation well; they often blur them.",
      "Higher-dimensional embeddings are always better; quality depends on training, and size has costs.",
    ],
    tradeoffs: [
      "Semantic matching of paraphrases versus weaker exact-term precision compared with lexical search.",
      "Larger embedding models improve quality but increase indexing cost, latency and storage.",
      "Hosted embedding APIs are convenient but send data to a third party; local models keep data in-house at operational cost.",
    ],
    failureModes: [
      "Query and documents embedded with different models or settings, producing meaningless similarities.",
      "Silent truncation of long chunks so the end of a passage is never represented.",
      "Stale embeddings after documents change but the index is not updated.",
    ],
    references: [
      { title: 'Sentence Transformers documentation', url: 'https://www.sbert.net/', kind: 'official' },
      { title: 'Efficient Estimation of Word Representations in Vector Space (Mikolov et al., 2013)', url: 'https://arxiv.org/abs/1301.3781', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:embeddings:1',
        prompt: 'Which code most clearly produces embeddings?',
        options: [
          'text.lower().split()',
          'model.encode(chunks, normalize_embeddings=True)',
          'json.dumps(chunks)',
          're.findall(r"[A-Z]+", text)',
        ],
        answerIndex: 1,
        explanation: 'encode() on an embedding model turns each text into a dense vector.',
        depth: 1,
      },
      {
        id: 'check:embeddings:2',
        prompt: 'A team switches to a new embedding model for queries only. What happens?',
        options: [
          'Search improves immediately',
          'Results become unreliable because query and document vectors now live in different spaces; the corpus must be re-embedded',
          'Nothing changes',
          'Only latency changes',
        ],
        answerIndex: 1,
        explanation: 'Similarity is only meaningful between vectors produced by the same model.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:vector-search',
    name: 'Vector search',
    aliases: ['semantic search', 'dense retrieval', 'k-nearest neighbors search', 'kNN search', 'vector database', 'similarity search'],
    category: 'ai-ml',
    summary:
      "Retrieving the items whose embedding vectors are most similar to a query vector (k-nearest neighbours), exactly or approximately, often through a vector index or vector database.",
    depths: {
      0: md`
        Instead of searching for documents that contain your exact words, you ask "find me things
        that *mean* something like this". The search compares map positions (embeddings) and returns
        the closest ones.
      `,
      1: md`
        Typical roles: the retrieval step of RAG, semantic search boxes, "similar items"
        recommendations, and de-duplication.

        How to recognise it in code:
        - vector stores: FAISS \`index.search(q, k)\`, Chroma \`collection.query(query_embeddings=..., n_results=k)\`,
          pgvector \`ORDER BY embedding <=> :q LIMIT k\`, Qdrant/Pinecone/Weaviate/Milvus/LanceDB clients
        - \`top_k\`, \`k=\`, \`similarity_search\`, \`metric\`/\`distance\` settings
        - an "embed the query, then search" sequence
      `,
      2: md`
        Illustrative example (exact search with FAISS, plus the pgvector equivalent):

        ~~~python
        import faiss
        import numpy as np

        d = 384
        doc_vecs = np.random.rand(10_000, d).astype("float32")   # stand-in for real embeddings
        faiss.normalize_L2(doc_vecs)                             # in place -> inner product == cosine
        index = faiss.IndexFlatIP(d)                             # exact (brute-force) inner-product index
        index.add(doc_vecs)

        q = np.random.rand(1, d).astype("float32")
        faiss.normalize_L2(q)
        scores, ids = index.search(q, 5)                          # top-5 most similar documents
        ~~~

        ~~~sql
        -- pgvector: <=> is cosine distance (smaller = more similar)
        SELECT id, text FROM chunks ORDER BY embedding <=> $1 LIMIT 5;
        ~~~
      `,
      3: md`
        Steps: embed the query with the same model used for documents → compare it with stored
        vectors using the configured metric (cosine, inner product or L2) → keep the top k → apply
        metadata filters → return ids, scores and payloads.

        Exact search compares against every vector (fine for small collections). Large collections
        use **approximate nearest neighbour** indexes. Filtering can be applied before the search
        (pre-filtering, needs index support) or after (post-filtering, may return fewer than k).
      `,
      4: md`
        kNN(q) = the k items x ∈ D with the highest sim(q, x) (or lowest distance).
        Brute force costs O(N·d) per query. For unit vectors, L2 distance and cosine similarity
        produce the same ranking (‖a − b‖² = 2 − 2cos(a, b)).

        Approximate search quality is measured against exact search:
        recall@k = |ANN_k(q) ∩ Exact_k(q)| / k.

        Prerequisites: embeddings, cosine similarity.
      `,
      5: md`
        Expert considerations:
        - **Use the metric the embedding model was trained for**.
        - **Always returns k results**: even when nothing is relevant; score thresholds need calibration
          per model and are not probabilities.
        - **Weak on exact terms** (tickers, error codes, ids) → hybrid search with BM25.
        - **Filters + ANN** interact badly when filters are selective (post-filtering returns too few).
        - **Freshness**: updates and deletes may need re-indexing or tombstones.
        - **You may not need a vector database**: for small or static corpora, a flat index or an
          extension of an existing database is simpler.
      `,
    },
    prerequisites: ['concept:embeddings', 'concept:cosine-similarity'],
    related: [
      'concept:approximate-nearest-neighbor',
      'concept:retrieval-augmented-generation',
      'concept:reranking',
      'concept:two-tower-retrieval',
      'concept:hybrid-search',
    ],
    alternatives: ['concept:lexical-search-bm25', 'concept:hybrid-search'],
    misconceptions: [
      "Vector search understands the question; it only finds vectors that are geometrically close.",
      "You always need a dedicated vector database; small collections work fine with brute force or a database extension.",
      "The top result is always relevant; vector search returns the k nearest items even if none are relevant.",
    ],
    tradeoffs: [
      "Semantic recall on paraphrases versus missed exact-term matches.",
      "Exact search is simple and perfectly accurate but scales linearly; ANN is fast but approximate.",
      "Managed vector databases add features and scale but also cost and another system to operate.",
    ],
    failureModes: [
      "Selective metadata filters applied after ANN search returning few or no results.",
      "Score thresholds copied from another embedding model filtering out good results.",
      "Index not updated after document deletions, returning removed or unauthorised content.",
    ],
    references: [
      { title: 'FAISS (official repository)', url: 'https://github.com/facebookresearch/faiss', kind: 'official' },
      { title: 'pgvector (official repository)', url: 'https://github.com/pgvector/pgvector', kind: 'official' },
      { title: 'Nearest neighbor search (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Nearest_neighbor_search', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:vector-search:1',
        prompt: 'Before searching a vector index, how must the user’s query be embedded?',
        options: [
          'With any embedding model',
          'With the same model (and preprocessing) used for the indexed documents',
          'With a larger model than the documents used',
          'It does not need to be embedded',
        ],
        answerIndex: 1,
        explanation: 'Distances are only meaningful within one embedding space.',
        depth: 3,
      },
      {
        id: 'check:vector-search:2',
        prompt: 'A vector search for the top 10 results is followed by a filter "region = APAC" that only 1% of documents match. What is the risk?',
        options: [
          'The filter will be ignored',
          'Post-filtering may leave few or zero results even though matching documents exist',
          'Scores become negative',
          'The index is deleted',
        ],
        answerIndex: 1,
        explanation: 'Selective filters need pre-filtering or filtered ANN support; otherwise the top-k candidates rarely satisfy them.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:approximate-nearest-neighbor',
    name: 'Approximate nearest neighbour (ANN) search',
    aliases: ['ANN', 'HNSW', 'IVF', 'product quantization', 'vector index', 'efSearch', 'nprobe'],
    category: 'ai-ml',
    summary:
      "Index structures and algorithms (HNSW graphs, inverted-file clustering, product quantisation) that find near-nearest vectors far faster than brute force, by accepting that some true neighbours may be missed.",
    depths: {
      0: md`
        To find the nearest café you could measure the distance to every building in the city — or
        ask a local, who points you to a neighbourhood, where someone else points you down a street.
        You arrive very quickly at a café that is almost certainly one of the closest, though not
        guaranteed to be *the* closest.
      `,
      1: md`
        Typical role: the index inside a vector database or library that makes semantic search fast
        over large collections.

        How to recognise it in code or config:
        - FAISS: \`IndexHNSWFlat(d, M)\`, \`index.hnsw.efSearch\`, \`IndexIVFFlat\` with \`nlist\`, \`index.nprobe\`, \`IndexIVFPQ\`
        - hnswlib: \`init_index(max_elements, ef_construction, M)\`, \`set_ef(...)\`
        - pgvector: \`CREATE INDEX ... USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64)\`,
          \`SET hnsw.ef_search = ...\`, or \`ivfflat\` with \`lists\` / \`ivfflat.probes\`
        - vector-database collection settings with "hnsw" or "ivf" parameters
      `,
      2: md`
        Illustrative example (hnswlib):

        ~~~python
        import hnswlib
        import numpy as np

        dim, n = 384, 100_000
        data = np.float32(np.random.random((n, dim)))     # stand-in for real embeddings

        index = hnswlib.Index(space="cosine", dim=dim)
        index.init_index(max_elements=n, ef_construction=200, M=16)   # build-time quality / graph degree
        index.add_items(data, np.arange(n))

        index.set_ef(64)          # query-time candidate list (efSearch); must be >= k
        labels, distances = index.knn_query(data[:1], k=10)
        ~~~

        Tune parameters by measuring recall@k against exact search on a sample of real queries.
      `,
      3: md`
        **HNSW (Hierarchical Navigable Small World)**: a multi-layer proximity graph. Each vector is
        inserted at a random maximum layer (higher layers are exponentially sparser) and linked to up
        to M near neighbours per layer. A query starts at an entry point on the top layer, greedily
        moves to closer neighbours, descends layer by layer, and on the bottom layer runs a best-first
        search keeping \`ef\` candidates.

        **IVF (inverted file)**: k-means clusters the vectors into \`nlist\` cells; a query scans only the
        \`nprobe\` closest cells.

        **PQ (product quantisation)**: splits each vector into m sub-vectors and replaces each with the
        id of its nearest centroid in a small codebook (commonly 256 centroids = 1 byte), compressing
        vectors heavily; distances are approximated from the codes.
      `,
      4: md`
        Exact nearest-neighbour search in high dimensions has no known method that is much better than
        linear scan in the worst case (the curse of dimensionality), so ANN relaxes the goal: return
        neighbours with high **recall@k** = |A ∩ E|/k against the exact set E, or within a factor
        (1 + ε) of the true distance.

        The HNSW paper (Malkov and Yashunin, arXiv 1603.09320) reports logarithmic-like scaling of search
        complexity with collection size on its benchmarks. PQ memory per vector is m·log₂(K) bits for m
        sub-quantisers with K centroids each, versus 32·d bits for float32.

        Prerequisites: vector search, graphs and graph theory, algorithmic complexity.
      `,
      5: md`
        Expert considerations (recall / latency / memory triangle):
        - **HNSW**: larger M → better recall, more memory, slower builds; larger efConstruction → better
          graph, slower builds; larger efSearch → higher recall, higher query latency.
        - **IVF**: more lists with fewer probes → faster but lower recall; nprobe is the main query-time knob.
        - **PQ** saves memory but loses precision; re-rank candidates with full vectors when accuracy matters.
        - **Updates and deletes**: HNSW deletes are often tombstones; heavy churn degrades quality until rebuilt.
        - **Filtered search** can collapse recall when filters are selective.
        - **Measure on your data**: index recall@k vs exact search is not the same as end-to-end relevance;
          for small corpora, exact search may be simpler and fast enough.
      `,
    },
    prerequisites: ['concept:vector-search', 'concept:graphs-and-graph-theory', 'concept:algorithmic-complexity'],
    related: ['concept:embeddings', 'concept:two-tower-retrieval', 'concept:cosine-similarity'],
    alternatives: [],
    misconceptions: [
      "ANN results are exact; some true nearest neighbours can be missed.",
      "Raising efSearch improves recall for free; it increases query latency.",
      "High index recall means search results are relevant; it only measures agreement with exact nearest neighbours of the embeddings.",
    ],
    tradeoffs: [
      "Higher recall versus lower latency and memory, controlled by M, efConstruction, efSearch, nlist and nprobe.",
      "Compression (PQ) reduces memory dramatically at the cost of distance accuracy.",
      "Graph indexes give excellent query speed but slower builds and harder updates than flat or IVF indexes.",
    ],
    failureModes: [
      "efSearch set below k or too low, silently returning poor neighbours.",
      "Recall degrading after many deletes/updates without index rebuilds.",
      "Index trained (IVF/PQ) on unrepresentative data, giving skewed clusters and poor recall.",
    ],
    references: [
      {
        title: 'Efficient and robust approximate nearest neighbor search using Hierarchical Navigable Small World graphs (Malkov & Yashunin)',
        url: 'https://arxiv.org/abs/1603.09320',
        kind: 'reference',
      },
      { title: 'FAISS wiki', url: 'https://github.com/facebookresearch/faiss/wiki', kind: 'official' },
      { title: 'hnswlib (official repository)', url: 'https://github.com/nmslib/hnswlib', kind: 'official' },
      { title: 'pgvector (official repository)', url: 'https://github.com/pgvector/pgvector', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:approximate-nearest-neighbor:1',
        prompt: 'In an IVF index, what does increasing nprobe do?',
        options: [
          'Builds more clusters',
          'Searches more clusters per query: higher recall, slower queries',
          'Compresses vectors more',
          'Deletes old vectors',
        ],
        answerIndex: 1,
        explanation: 'nprobe is the number of nearest cells scanned at query time — a recall/latency knob.',
        depth: 3,
      },
      {
        id: 'check:approximate-nearest-neighbor:2',
        prompt: 'You raise HNSW efSearch from 40 to 200. What should you expect?',
        options: [
          'Lower recall and lower latency',
          'Higher recall and higher query latency',
          'No change, efSearch only affects builds',
          'Less memory usage',
        ],
        answerIndex: 1,
        explanation: 'efSearch is the size of the query-time candidate list: larger explores more of the graph.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:retrieval-augmented-generation',
    name: 'Retrieval-augmented generation (RAG)',
    aliases: ['RAG', 'grounded generation', 'retrieve-then-generate', 'question answering over documents'],
    category: 'ai-ml',
    summary:
      "Answering with an LLM by first retrieving relevant passages from a knowledge source and inserting them into the prompt, so the answer can be grounded in — and cite — those passages.",
    depths: {
      0: md`
        An open-book exam: instead of answering from memory, the student first looks up the relevant
        pages, then writes an answer that quotes them. If the right page is never found, even a great
        student cannot answer well.
      `,
      1: md`
        Typical structure: an **ingestion** side (parse documents → chunk → embed and/or index →
        store with metadata) and a **query** side (retrieve candidates → optionally rerank → build a
        prompt with the best passages → generate → cite and verify).

        How to recognise it in code:
        - retrieval calls (\`similarity_search\`, \`retriever.invoke\`, \`index.search\`, BM25 queries) followed
          by prompt building with a \`context\` variable
        - chunk ids or source metadata passed into prompts and returned as citations
        - parameters such as \`top_k\`, \`max_context_tokens\`, reranker settings
      `,
      2: md`
        Illustrative example (framework-free outline):

        ~~~python
        def answer(question: str) -> dict:
            hits = hybrid_search(question, k=20)          # lexical + vector candidates
            hits = rerank(question, hits)[:5]             # optional second stage
            context = "".join(f'<doc id="{h.id}">{h.text}</doc>' for h in hits)
            reply = llm(
                system="Answer only from the documents. Cite ids like [doc-12]. "
                       "If the documents do not contain the answer, say so.",
                user=f"<documents>{context}</documents> Question: {question}",
            )
            return {"answer": reply, "sources": [h.id for h in hits]}
        ~~~

        Keep the retrieved ids: they are the evidence trail for citations and for evaluating retrieval.
      `,
      3: md`
        Quality is the product of several stages:
        1. **Chunking** decides what units can be retrieved.
        2. **Retrieval** (dense, lexical or hybrid) must put the evidence into the candidate set —
           this bounds everything downstream.
        3. **Reranking** reorders candidates so the best fit in the context budget.
        4. **Context assembly** deduplicates, orders and trims passages to a token budget.
        5. **Generation** with instructions to cite and to refuse when evidence is missing.
        6. **Verification** (optional): check that cited passages actually support each claim.
      `,
      4: md`
        The original RAG formulation (Lewis et al., 2020) treats retrieved documents z as a latent
        variable and marginalises over the top-k:

        p(y | x) ≈ Σ_(z ∈ top-k(x)) p_η(z | x) · p_θ(y | x, z)

        Most applications today simply concatenate retrieved passages into the prompt. Either way,
        answer quality ≤ what is achievable from the retrieved set: if recall@k of the needed evidence
        is low, generation cannot recover it.

        Prerequisites: large language models, text chunking, vector search.
      `,
      5: md`
        Expert considerations:
        - **Evaluate stages separately**: retrieval (recall@k of gold evidence, nDCG) and generation
          (faithfulness to sources, answer correctness) fail for different reasons.
        - **Context budget**: more passages raise recall but add cost, latency and distraction.
        - **Freshness and access control**: stale indexes and documents the user may not see must be handled
          at retrieval time.
        - **Prompt injection**: retrieved documents are untrusted input.
        - **Citations can be wrong**: verify that cited passages support the claims.
        - **When not to use**: small knowledge that fits in the prompt, or structured questions better
          answered by SQL or an API tool.
      `,
    },
    prerequisites: ['concept:large-language-models', 'concept:text-chunking', 'concept:vector-search'],
    related: [
      'concept:hybrid-search',
      'concept:reranking',
      'concept:lexical-search-bm25',
      'concept:embeddings',
      'concept:llm-evaluation',
      'concept:prompt-injection',
    ],
    alternatives: ['concept:tool-calling'],
    misconceptions: [
      "RAG eliminates hallucinations; models can still ignore, misread or go beyond the retrieved text.",
      "Retrieving more chunks always improves answers; irrelevant context can distract and costs more.",
      "RAG requires a vector database; lexical search or any retriever can supply the context.",
    ],
    tradeoffs: [
      "Up-to-date, citable answers without retraining versus added infrastructure (index, ingestion) and latency.",
      "Larger top-k improves recall but increases tokens, cost and the chance of distraction.",
      "Simple single-shot retrieval is predictable; agentic multi-step retrieval handles complex questions at higher cost.",
    ],
    failureModes: [
      "Needed evidence never retrieved (low recall), so the model answers from prior knowledge or refuses.",
      "Fabricated or mismatched citations pointing to passages that do not support the claim.",
      "Instructions hidden in retrieved documents hijacking the answer.",
      "Stale index returning outdated or deleted content.",
    ],
    references: [
      { title: 'Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks (Lewis et al., 2020)', url: 'https://arxiv.org/abs/2005.11401', kind: 'reference' },
      ANTHROPIC_DOCS,
    ],
    checks: [
      {
        id: 'check:retrieval-augmented-generation:1',
        prompt: 'In a RAG system, which stage puts an upper bound on answer quality?',
        options: [
          'The font used in the UI',
          'Retrieval: if the evidence is not retrieved, the model cannot ground the answer in it',
          'The temperature setting',
          'The number of users',
        ],
        answerIndex: 1,
        explanation: 'Generation can only use what retrieval provides; measure retrieval recall separately.',
        depth: 3,
      },
      {
        id: 'check:retrieval-augmented-generation:2',
        prompt: 'Answers are often wrong. How do you find out whether retrieval or generation is at fault?',
        options: [
          'Switch to a bigger model and see',
          'Evaluate separately: check whether gold evidence is in the retrieved set (recall@k), then whether answers are faithful to it',
          'Increase top_k to 100',
          'Remove citations',
        ],
        answerIndex: 1,
        explanation: 'Stage-wise evaluation localises failures instead of guessing.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:text-chunking',
    name: 'Text chunking',
    aliases: ['chunking', 'document splitting', 'text splitter', 'chunk size', 'chunk overlap', 'passage segmentation'],
    category: 'ai-ml',
    summary:
      "Splitting documents into smaller passages (by tokens, sentences, sections or structure) before embedding and indexing, so retrieval returns focused units that fit the model's limits.",
    depths: {
      0: md`
        Cutting a long book into index cards, each with one idea, so you can pull out exactly the
        card that answers a question instead of handing someone the whole book.
      `,
      1: md`
        Typical role: the ingestion step of a RAG or search pipeline, between document parsing and
        embedding.

        How to recognise it in code:
        - text splitters such as \`RecursiveCharacterTextSplitter(chunk_size=..., chunk_overlap=...)\`, \`split_text\`
        - token counting with a tokenizer to size chunks; sliding windows with overlap
        - metadata attached to each chunk: source file, page, section heading, character offsets, \`chunk_id\`
        - structure-aware splitting by Markdown/HTML headings, code functions or table rows
      `,
      2: md`
        Illustrative example (word windows with overlap; words approximate tokens):

        ~~~python
        def chunk_words(text: str, size: int = 200, overlap: int = 40) -> list[dict]:
            words = text.split()
            if not words:
                return []
            step = size - overlap
            chunks = []
            for start in range(0, max(len(words) - overlap, 1), step):
                chunks.append({"start_word": start,                       # provenance for citations
                               "text": " ".join(words[start:start + size])})
            return chunks
        ~~~

        Production splitters count real tokens with the embedding model's tokenizer and prefer natural
        boundaries (paragraphs, sentences, headings).
      `,
      3: md`
        Strategies:
        - **Fixed-size windows** (tokens or characters) with overlap — simple and predictable
        - **Recursive splitting** on separators (sections → paragraphs → sentences → words) until pieces fit
        - **Structure-aware**: headings, list items, code blocks, table rows kept intact
        - **Semantic chunking**: split where adjacent sentences' embeddings diverge
        - **Parent–child ("small-to-big")**: retrieve small chunks, then pass their larger parent section to the model
        - **Contextual headers**: prepend document title/section path to each chunk before embedding

        Keep provenance (source, offsets) so answers can cite exact locations.
      `,
      4: md`
        For a document of N tokens, chunk size c and overlap o (o < c), the number of chunks is about
        ⌈(N − o)/(c − o)⌉ and the total tokens embedded is about N·c/(c − o): overlap multiplies
        indexing cost by c/(c − o) (e.g. c = 500, o = 100 → 1.25×).

        Each chunk is compressed into one vector, an information bottleneck: the longer and more
        topically mixed a chunk, the more its embedding averages unrelated content.
        Prerequisite: embeddings.
      `,
      5: md`
        Expert considerations:
        - **Too small**: loses context (pronouns, table headers), fragments answers.
        - **Too large**: dilutes embeddings, fewer chunks fit in the prompt, citations become vague.
        - **Model limits**: chunks longer than the embedding model's maximum input are truncated silently.
        - **Structure**: tables, code and lists broken mid-structure become unreadable.
        - **Overlap** helps boundary cases but duplicates results and increases cost.
        - **No universal optimum**: tune chunking with retrieval metrics on your own queries; re-chunking
          requires re-embedding.
      `,
    },
    prerequisites: ['concept:embeddings'],
    related: ['concept:retrieval-augmented-generation', 'concept:vector-search', 'concept:lexical-search-bm25', 'concept:large-language-models'],
    alternatives: [],
    misconceptions: [
      "There is one optimal chunk size for all documents and models.",
      "Characters and tokens are interchangeable when sizing chunks.",
      "Overlap is free; it increases the number of embeddings, storage and duplicate hits.",
    ],
    tradeoffs: [
      "Small chunks give precise matches and citations; large chunks keep context but dilute relevance.",
      "Structure-aware splitting preserves meaning but needs format-specific parsing.",
      "Overlap reduces boundary misses at the cost of more storage and duplicate results.",
    ],
    failureModes: [
      "Silent truncation when chunks exceed the embedding model's input limit.",
      "Tables split from their headers so numbers lose meaning.",
      "Lost provenance (no offsets/page numbers), making citations impossible to verify.",
    ],
    references: [
      { title: 'Sentence Transformers documentation (input length limits)', url: 'https://www.sbert.net/', kind: 'official' },
      { title: 'Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks (Lewis et al., 2020)', url: 'https://arxiv.org/abs/2005.11401', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:text-chunking:1',
        prompt: 'Chunks of 500 tokens with 100 tokens of overlap: roughly how much more text is embedded than without overlap?',
        options: ['The same amount', 'About 1.25× as much', 'About 2× as much', 'About 5× as much'],
        answerIndex: 1,
        explanation: 'Total ≈ N·c/(c − o) = N·500/400 = 1.25·N.',
        depth: 4,
      },
      {
        id: 'check:text-chunking:2',
        prompt: 'Your chunks are 2,000 tokens but the embedding model accepts 512. What happens?',
        options: [
          'The model automatically summarises the chunk',
          'Typically the input is truncated, so most of each chunk is never represented in its embedding',
          'An embedding of 2,000 dimensions is produced',
          'Nothing; length does not matter',
        ],
        answerIndex: 1,
        explanation: 'Many embedding libraries truncate silently; size chunks to the model’s limit.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:lexical-search-bm25',
    name: 'Lexical search and BM25',
    aliases: ['BM25', 'Okapi BM25', 'keyword search', 'full-text search', 'inverted index', 'TF-IDF', 'sparse retrieval'],
    category: 'ai-ml',
    summary:
      "Keyword-based retrieval that scores documents by matching query terms, weighting rare terms more (IDF), saturating repeated terms and normalising for document length — usually over an inverted index.",
    depths: {
      0: md`
        The index at the back of a book: look up the words in your question, see which pages contain
        them, and favour pages where rare, specific words appear — "amortisation" tells you more than
        "the".
      `,
      1: md`
        Typical roles: search boxes, the lexical half of hybrid retrieval in RAG, and lookups of exact
        identifiers (ticker symbols, error codes, product SKUs, function names).

        How to recognise it in code:
        - \`rank_bm25\` (\`BM25Okapi\`), Elasticsearch/OpenSearch \`match\`/\`multi_match\` queries, Lucene, Tantivy
        - SQLite FTS5 (\`CREATE VIRTUAL TABLE ... USING fts5\`, \`MATCH\`, \`bm25()\`), Postgres \`to_tsvector\`/\`ts_rank\`
          (note: \`ts_rank\` is a different ranking function, not BM25)
        - tokenisation, lowercasing, stemming and stop-word code; parameters \`k1\` and \`b\`
      `,
      2: md`
        Illustrative example (Python \`rank_bm25\` and SQLite FTS5):

        ~~~python
        from rank_bm25 import BM25Okapi

        corpus = ["revenue grew in q3", "q3 operating margin fell", "the cat sat on the mat"]
        bm25 = BM25Okapi([doc.split() for doc in corpus])      # library default k1 and b
        scores = bm25.get_scores("q3 revenue".split())          # highest for the first document
        ~~~

        ~~~sql
        CREATE VIRTUAL TABLE docs USING fts5(body);
        -- FTS5's bm25() returns smaller (more negative) values for better matches, so sort ascending
        SELECT rowid, bm25(docs) AS score FROM docs WHERE docs MATCH 'q3 revenue' ORDER BY score LIMIT 10;
        ~~~
      `,
      3: md`
        An **inverted index** maps each term to a postings list (document ids, term frequencies,
        optionally positions). At query time the query is tokenised exactly like the documents, the
        postings for each query term are fetched, per-document scores are accumulated, and a heap
        keeps the top k. Engines skip low-scoring documents early with algorithms such as WAND or
        MaxScore. Analysers (lowercasing, stemming, stop words, n-grams) decide what counts as a match.
      `,
      4: md`
        BM25 score of document D for query Q:

        score(D, Q) = Σ_(q ∈ Q) IDF(q) · f(q, D)·(k₁ + 1) / ( f(q, D) + k₁·(1 − b + b·|D|/avgdl) )

        - f(q, D): frequency of term q in D; |D|: document length; avgdl: average length
        - k₁ (commonly 1.2–2.0) controls term-frequency saturation; b (commonly 0.75) controls length normalisation
        - IDF(q) = ln( 1 + (N − n(q) + 0.5)/(n(q) + 0.5) ) in the Lucene variant, with N documents and
          n(q) documents containing q

        Background: Robertson and Zaragoza, "The Probabilistic Relevance Framework: BM25 and Beyond" (2009).
        Prerequisite: data structures (hash maps, lists).
      `,
      5: md`
        Expert considerations:
        - **Strengths**: exact and rare terms, identifiers and numbers, no training, cheap, explainable.
        - **Weaknesses**: vocabulary mismatch (synonyms, paraphrases), typos, cross-lingual queries.
        - **Tokenisation is decisive**: "Q3", "10-K", "user_id" or "E1234" may be split or normalised in
          surprising ways; test the analyser on real queries.
        - **Scores are not comparable** across queries or indexes, which is why rank-based fusion (RRF)
          is popular in hybrid search.
        - **Tuning**: adjust k₁ and b only with labelled queries; defaults are reasonable starting points.
      `,
    },
    prerequisites: ['concept:data-structures'],
    related: ['concept:hybrid-search', 'concept:reciprocal-rank-fusion', 'concept:retrieval-augmented-generation', 'concept:text-chunking', 'concept:ranking-metrics'],
    alternatives: ['concept:vector-search', 'concept:hybrid-search'],
    misconceptions: [
      "BM25 is obsolete and always worse than embeddings; it remains a strong baseline, especially for exact terms.",
      "BM25 scores are probabilities or comparable across different queries.",
      "Repeating a term many times increases the score linearly; term frequency saturates via k₁.",
    ],
    tradeoffs: [
      "Precise exact-term matching versus missing synonyms and paraphrases.",
      "Aggressive normalisation (stemming, stop words) improves recall but can hurt precision and phrase queries.",
      "Very cheap and interpretable compared with neural retrieval, but needs careful tokenisation for domain terms.",
    ],
    failureModes: [
      "Tokenizer splitting identifiers so exact codes never match.",
      "Queries phrased differently from the documents (paraphrase) returning nothing relevant.",
      "Mixing raw BM25 scores with cosine scores in a weighted sum without normalisation.",
    ],
    references: [
      { title: 'Okapi BM25 (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Okapi_BM25', kind: 'reference' },
      { title: 'SQLite FTS5 extension', url: 'https://www.sqlite.org/fts5.html', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:lexical-search-bm25:1',
        prompt: 'In BM25, what does the parameter k₁ control?',
        options: [
          'How many documents are returned',
          'How quickly repeated occurrences of a term stop adding to the score (saturation)',
          'The embedding dimension',
          'The language of the index',
        ],
        answerIndex: 1,
        explanation: 'Larger k₁ lets term frequency matter longer; smaller k₁ saturates faster.',
        depth: 4,
      },
      {
        id: 'check:lexical-search-bm25:2',
        prompt: 'A user searches for the exact error code "ERR_4012". Which retriever is most likely to find documents containing it?',
        options: [
          'Pure vector search',
          'Lexical (BM25) search with a tokenizer that keeps the code intact',
          'A random sample of documents',
          'Reranking alone',
        ],
        answerIndex: 1,
        explanation: 'Exact identifiers are a strength of lexical search and a known weakness of embeddings.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:hybrid-search',
    name: 'Hybrid search',
    aliases: ['hybrid retrieval', 'lexical + vector search', 'sparse + dense retrieval', 'fusion retrieval', 'ensemble retriever'],
    category: 'ai-ml',
    summary:
      "Combining lexical (e.g. BM25) and vector retrieval so results benefit from both exact term matching and semantic similarity — usually by fusing the two ranked lists (e.g. with RRF) or blending normalised scores.",
    depths: {
      0: md`
        You ask two librarians. One finds books containing your exact words; the other finds books
        about the same idea even when the words differ. Then you merge their recommendations,
        favouring books both of them suggested.
      `,
      1: md`
        Typical role: the retriever in RAG over business documents, where users mix exact terms
        (tickers, product names, clause numbers) with paraphrased questions.

        How to recognise it in code:
        - two retrieval calls (BM25/full-text and vector) followed by a merge step
        - fusion functions (\`rrf\`, \`fuse\`, \`1 / (k + rank)\`) or weighted blends (\`alpha * dense + (1 - alpha) * sparse\`)
        - engine features: Weaviate \`hybrid(alpha=...)\`, Elasticsearch/OpenSearch hybrid queries with RRF,
          LangChain \`EnsembleRetriever(weights=...)\`
        - candidate depths per retriever (e.g. 50 each) larger than the final k
      `,
      2: md`
        Illustrative example:

        ~~~python
        def hybrid_search(query: str, k: int = 10, depth: int = 50) -> list[str]:
            lexical = bm25_search(query, k=depth)      # doc ids, best first
            dense = vector_search(query, k=depth)      # doc ids, best first
            return rrf_fuse([lexical, dense], k=60)[:k]   # see the reciprocal rank fusion card

        # Alternative: weighted blend of per-query min-max normalised scores
        def minmax(scores: dict[str, float]) -> dict[str, float]:
            lo, hi = min(scores.values()), max(scores.values())
            return {d: (s - lo) / (hi - lo) if hi > lo else 1.0 for d, s in scores.items()}
        ~~~

        Rank-based fusion avoids comparing BM25 scores with cosine similarities directly.
      `,
      3: md`
        Pipeline: run both retrievers with a candidate depth N → merge by **rank-based fusion** (RRF:
        robust, no score calibration) or **score fusion** (normalise each list's scores, then weight
        them with α, which must be tuned) → deduplicate by document/chunk id → optionally rerank the
        top results with a cross-encoder → return the final k.

        Because each retriever fails differently (lexical misses paraphrases, dense misses exact
        identifiers), their union usually covers more relevant documents than either alone.
      `,
      4: md`
        Two common fusion rules for document d:

        - RRF: score(d) = Σ_i 1/(k + rank_i(d)) over the retrievers that returned d
        - Convex combination: score(d) = α·ŝ_dense(d) + (1 − α)·ŝ_lex(d), with
          ŝ = (s − min)/(max − min) computed per query

        Before truncation, the union's recall is at least the maximum of the individual recalls,
        because every candidate from either list is kept; truncating to k afterwards can lose some.

        Prerequisites: lexical search (BM25), vector search, reciprocal rank fusion.
      `,
      5: md`
        Expert considerations:
        - **Measure, do not assume**: compare lexical-only, vector-only and hybrid on labelled queries with
          recall@k and nDCG@k; gains vary by domain and query mix.
        - **Cost**: two indexes to build, keep in sync and query; latency is bounded by the slower retriever
          unless they run in parallel.
        - **Candidate depth** affects results; too shallow and fusion has little to work with.
        - **Weighted blends** are sensitive to score distributions that shift between queries and model versions.
        - **Not a substitute** for good chunking or reranking; they address different problems.
      `,
    },
    prerequisites: ['concept:lexical-search-bm25', 'concept:vector-search', 'concept:reciprocal-rank-fusion'],
    related: ['concept:reranking', 'concept:retrieval-augmented-generation', 'concept:ranking-metrics', 'concept:embeddings'],
    alternatives: ['concept:lexical-search-bm25', 'concept:vector-search'],
    misconceptions: [
      "Hybrid search is always better than either retriever alone; it usually helps but must be verified on your data.",
      "You can simply add raw BM25 scores and cosine similarities; they are on different, query-dependent scales.",
      "Hybrid search removes the need for reranking; reranking addresses ordering quality within the candidates.",
    ],
    tradeoffs: [
      "Better coverage of both exact and semantic matches versus two indexes, more latency and more moving parts.",
      "RRF is robust and parameter-light; weighted score fusion can be tuned further but needs normalisation and labelled data.",
      "Deeper candidate lists improve fusion quality at higher retrieval cost.",
    ],
    failureModes: [
      "Indexes out of sync, so one retriever returns documents the other no longer has.",
      "Un-normalised score blending letting one retriever dominate silently.",
      "Duplicate chunks from both lists occupying several context slots.",
    ],
    references: [
      { title: 'Okapi BM25 (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Okapi_BM25', kind: 'reference' },
      { title: 'Dense Passage Retrieval for Open-Domain Question Answering (Karpukhin et al., 2020)', url: 'https://arxiv.org/abs/2004.04906', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:hybrid-search:1',
        prompt: 'Why do many hybrid systems fuse by rank (e.g. RRF) instead of adding BM25 and cosine scores?',
        options: [
          'Ranks are faster to store',
          'The two score types are on different, query-dependent scales, so raw sums are not meaningful',
          'Cosine scores are always negative',
          'BM25 does not produce scores',
        ],
        answerIndex: 1,
        explanation: 'Rank-based fusion sidesteps score calibration; score fusion needs per-query normalisation and tuning.',
        depth: 3,
      },
      {
        id: 'check:hybrid-search:2',
        prompt: 'How should a team decide whether hybrid search beats lexical-only search for their product?',
        options: [
          'Trust that hybrid is always better',
          'Compare both on a labelled query set using metrics like recall@k and nDCG@k',
          'Pick whichever is faster',
          'Ask users which sounds better',
        ],
        answerIndex: 1,
        explanation: 'Retrieval improvements are data-dependent and must be measured on representative queries.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:reciprocal-rank-fusion',
    name: 'Reciprocal rank fusion (RRF)',
    aliases: ['RRF', 'rank fusion', 'reciprocal rank fusion', 'rank aggregation'],
    category: 'ai-ml',
    summary:
      "A rank-based method for merging several ranked lists: each document scores the sum of 1/(k + rank) over the lists it appears in, so items ranked well by several retrievers rise to the top without any score calibration.",
    depths: {
      0: md`
        Several judges each publish their top-10 dishes. To combine them, give each dish points that
        shrink with its position on each list, and add the points up. A dish that is near the top
        for many judges wins, even if no single judge put it first.
      `,
      1: md`
        Typical role: the merge step of hybrid search (lexical + vector), or combining results from
        several query rewrites.

        How to recognise it in code:
        - a function that fuses two (or more) ranked lists with \`1 / (k + rank)\`
        - a constant \`k = 60\` (the conventional default)
        - a dictionary accumulating scores per document id across lists, then sorting by fused score
        - names like \`rrf\`, \`reciprocal_rank_fusion\`, \`fuse_results\`; engine options such as an RRF
          "rank constant"
      `,
      2: md`
        Illustrative example:

        ~~~python
        from collections import defaultdict

        def rrf_fuse(ranked_lists: list[list[str]], k: int = 60) -> list[str]:
            scores: dict[str, float] = defaultdict(float)
            for ranking in ranked_lists:
                for rank, doc_id in enumerate(ranking, start=1):   # ranks are 1-based
                    scores[doc_id] += 1.0 / (k + rank)
            return sorted(scores, key=scores.get, reverse=True)

        rrf_fuse([["a", "b", "c"], ["c", "a", "d"]])
        # a: 1/61 + 1/62 ≈ 0.03252   c: 1/63 + 1/61 ≈ 0.03227
        # b: 1/62 ≈ 0.01613          d: 1/63 ≈ 0.01587   -> ['a', 'c', 'b', 'd']
        ~~~
      `,
      3: md`
        Mechanism:
        - Only **ranks** are used; raw scores are ignored, so lists from very different systems combine safely.
        - A document missing from a list gets no contribution from it.
        - The constant k dampens the advantage of top positions: with large k, positions 1 and 10 are
          worth nearly the same; with small k, the top ranks dominate.
        - Candidate depth (how many results each list contributes) changes the outcome.
        - Ties should be broken deterministically (e.g. by best single rank, then id).
        - Weighted RRF multiplies each list's contribution by a weight when retrievers are not equally trustworthy.
      `,
      4: md`
        For a set of rankings R and document d:

        **RRF(d) = Σ_(r ∈ R) 1 / (k + r(d))**

        where r(d) is the 1-based position of d in ranking r (the term is omitted if d is absent).

        The relative value of rank 1 versus rank 10 in one list is (k + 10)/(k + 1): about 1.15 for
        k = 60 but 10 for k = 0 — so k controls how "flat" the fusion is.

        The method and the k = 60 setting come from Cormack, Clarke and Büttcher, "Reciprocal Rank
        Fusion outperforms Condorcet and individual Rank Learning Methods" (SIGIR 2009). Cited by title
        only; no link is included because a stable URL could not be verified offline.

        Prerequisites: lexical search (BM25), vector search.
      `,
      5: md`
        Expert considerations:
        - **k = 60 is a convention**, chosen in the original paper's experiments, not a universal optimum;
          tune it only if you have labelled queries showing it matters.
        - **Information loss**: a highly confident match and a marginal one at the same rank count the
          same; score-based fusion or a reranker can use that information.
        - **Depth sensitivity**: fusing top-10 lists vs top-100 lists can produce different orders.
        - **RRF vs reranking**: RRF is cheap, unsupervised and needs no model; a cross-encoder reranker is
          usually more accurate but adds latency and cost. A common design is RRF to merge, then rerank
          the top candidates.
        - **It cannot add documents**: fusion only reorders the union of the input lists.
      `,
    },
    prerequisites: ['concept:lexical-search-bm25', 'concept:vector-search'],
    related: ['concept:hybrid-search', 'concept:ranking-metrics', 'concept:retrieval-augmented-generation'],
    alternatives: ['concept:reranking'],
    misconceptions: [
      "k = 60 is the optimal value for every dataset; it is a widely used default from the original paper.",
      "RRF requires scores to be normalised first; it uses only ranks.",
      "RRF finds documents that the individual retrievers missed; it only reorders the union of their results.",
    ],
    tradeoffs: [
      "Simplicity and robustness to incompatible score scales versus ignoring how confident each retriever was.",
      "Larger k flattens rank differences (more consensus-driven); smaller k favours each list's top results.",
      "Fusing deeper candidate lists can improve recall but costs more retrieval work.",
    ],
    failureModes: [
      "Using 0-based ranks inconsistently across lists, subtly changing results.",
      "Non-deterministic tie ordering causing results to change between runs.",
      "Duplicate ids differing only by formatting (e.g. chunk ids) being treated as different documents.",
    ],
    // The primary source (Cormack, Clarke & Büttcher, SIGIR 2009) is cited by title in D4; no link is
    // listed because a stable URL could not be verified offline (FR-11: do not invent links).
    references: [],
    checks: [
      {
        id: 'check:reciprocal-rank-fusion:1',
        prompt: 'With k = 60, list 1 = [a, b, c] and list 2 = [c, a, d] (1-based ranks), what is the fused order?',
        options: ['c, a, b, d', 'a, c, b, d', 'a, b, c, d', 'b, a, c, d'],
        answerIndex: 1,
        explanation: 'a = 1/61 + 1/62 ≈ 0.0325, c = 1/63 + 1/61 ≈ 0.0323, b = 1/62, d = 1/63.',
        depth: 2,
      },
      {
        id: 'check:reciprocal-rank-fusion:2',
        prompt: 'What happens to RRF as the constant k increases?',
        options: [
          'Top ranks dominate more strongly',
          'Differences between rank positions shrink, so agreement across lists matters more than top placement',
          'Documents absent from a list get penalised',
          'Raw scores start to be used',
        ],
        answerIndex: 1,
        explanation: 'The ratio between rank 1 and rank n contributions, (k + n)/(k + 1), approaches 1 as k grows.',
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:reranking',
    name: 'Reranking',
    aliases: ['reranker', 'cross-encoder reranking', 're-ranking', 'second-stage ranking', 'retrieve and rerank'],
    category: 'ai-ml',
    summary:
      "A second retrieval stage that rescores a small set of candidates with a more expensive, more accurate model (such as a cross-encoder or an LLM) that reads the query and each candidate together.",
    depths: {
      0: md`
        First you skim a library catalogue and pull 50 books that might help. Then you read the
        first pages of each with your question in mind and put the best five on top. The careful
        second look is reranking.
      `,
      1: md`
        Typical role: after hybrid or vector retrieval and before building the LLM prompt in RAG, or
        as the final ranking stage in search and recommendation.

        How to recognise it in code:
        - \`CrossEncoder("...").predict([(query, passage), ...])\` (sentence-transformers)
        - hosted rerank APIs called with \`query\`, \`documents\` and \`top_n\`
        - an LLM prompt asking to score or order passages
        - a pattern "retrieve k = 50 → rerank → keep 5"
      `,
      2: md`
        Illustrative example (sentence-transformers cross-encoder):

        ~~~python
        from sentence_transformers import CrossEncoder

        reranker = CrossEncoder("cross-encoder/ms-marco-MiniLM-L-6-v2")
        query = "How did Q3 revenue change?"
        candidates = ["Revenue rose 12% in Q3.", "Q3 headcount was flat.", "Q4 revenue guidance is cautious."]

        scores = reranker.predict([(query, c) for c in candidates])     # one forward pass per pair
        reranked = [c for _, c in sorted(zip(scores, candidates), key=lambda t: t[0], reverse=True)]
        ~~~
      `,
      3: md`
        **Bi-encoders** (embedding models) encode query and document separately, so document vectors
        can be precomputed and searched quickly. **Cross-encoders** feed query and document *together*
        through the model, letting every query token attend to every document token — more accurate,
        but nothing can be precomputed: each query needs one model pass per candidate. Hence the
        two-stage design: a cheap, high-recall first stage, then an expensive, high-precision reranker on
        a few dozen candidates. The reranker can only reorder what the first stage returned.
      `,
      4: md`
        Two-stage ranking:
        - Stage 1 returns a candidate set C(q) of size N; its recall@N bounds final quality.
        - Stage 2 orders C(q) by s(q, d) = f_θ([q; d]) (joint encoding), versus the bi-encoder form
          s(q, d) = ⟨g(q), h(d)⟩.
        - Cost per query ≈ N × cost(f_θ), so N is a direct latency knob.

        Applying BERT-style cross-encoders to passage reranking was shown by Nogueira and Cho, "Passage
        Re-ranking with BERT" (2019).
        Prerequisites: vector search, machine-learning basics.
      `,
      5: md`
        Expert considerations:
        - **Depth N**: larger N gives the reranker more chances to find relevant items but costs latency
          linearly; choose with measurements.
        - **"What if the reranker is removed?"**: the final order falls back to the first-stage (e.g. RRF)
          order; relevant passages that only the reranker promoted into the top-k context drop out.
          Predict the impact by evaluating both configurations on labelled queries.
        - **Domain shift**: off-the-shelf rerankers trained on web data may underperform on specialised text.
        - **Scores are not calibrated probabilities**; thresholds across queries are risky.
        - **Long passages** get truncated to the model's input limit.
        - **LLM rerankers** add cost and non-determinism and can show position bias.
      `,
    },
    prerequisites: ['concept:vector-search', 'concept:machine-learning-basics'],
    related: ['concept:hybrid-search', 'concept:two-tower-retrieval', 'concept:ranking-metrics', 'concept:retrieval-augmented-generation'],
    alternatives: ['concept:reciprocal-rank-fusion'],
    misconceptions: [
      "A reranker can find documents the retriever missed; it only reorders the candidates it is given.",
      "Reranker scores are probabilities of relevance that can be compared across queries.",
      "Reranking is always worth it; for some workloads the latency and cost outweigh the quality gain.",
    ],
    tradeoffs: [
      "Higher precision at the top versus added latency and compute per query.",
      "More candidates (larger N) improve potential quality but scale cost linearly.",
      "Hosted rerank APIs are easy but send data to a third party; local models need GPU/CPU capacity.",
    ],
    failureModes: [
      "First-stage recall too low, so reranking cannot surface the needed evidence.",
      "Timeouts under load when N is large and the reranker runs on CPU.",
      "Passages truncated before the relevant sentence, so the reranker scores them low.",
    ],
    references: [
      { title: 'Sentence Transformers documentation (cross-encoders)', url: 'https://www.sbert.net/', kind: 'official' },
      { title: 'Passage Re-ranking with BERT (Nogueira & Cho, 2019)', url: 'https://arxiv.org/abs/1901.04085', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:reranking:1',
        prompt: 'Why is a cross-encoder reranker applied to a few dozen candidates rather than the whole corpus?',
        options: [
          'It can only read short documents',
          'It must run the model on every (query, document) pair at query time, with nothing precomputable, so cost grows with each document scored',
          'Cross-encoders are less accurate than embeddings',
          'Vector databases forbid it',
        ],
        answerIndex: 1,
        explanation: 'Joint encoding is accurate but expensive; a cheap first stage narrows the set.',
        depth: 3,
      },
      {
        id: 'check:reranking:2',
        prompt: 'A RAG pipeline retrieves 50 candidates, reranks them and keeps the top 5. What happens if the reranking step is removed?',
        options: [
          'Nothing changes',
          'The top 5 become the first 5 of the first-stage order; evidence that only the reranker promoted drops out of the prompt',
          'The pipeline retrieves more documents automatically',
          'Answers always improve because latency drops',
        ],
        answerIndex: 1,
        explanation: 'The context then depends entirely on first-stage ordering; measure the impact on labelled queries.',
        depth: 5,
      },
    ],
  }),
];

// =============================================================================
// Machine learning and evaluation concepts
// =============================================================================

const mlConcepts: Concept[] = [
  // ---------------------------------------------------------------------------
  card({
    id: 'concept:machine-learning-basics',
    name: 'Machine learning basics',
    aliases: ['machine learning', 'ML', 'supervised learning', 'model training', 'fit/predict', 'features and labels'],
    category: 'ai-ml',
    summary:
      "Building models that learn patterns from example data (features and, for supervised learning, labels) to make predictions on new data, instead of following hand-written rules.",
    depths: {
      0: md`
        A child learns to tell ripe from unripe fruit by seeing many examples, not by reading a
        rulebook. Machine learning does the same: show a program many labelled examples, and it
        works out its own rules for new cases — which can be right, or confidently wrong if the
        examples were misleading.
      `,
      1: md`
        Typical roles: classifiers (spam, fraud, churn), regressors (price, demand), ranking and
        recommendation models, anomaly detection, and embedding models.

        How to recognise it in code:
        - \`fit(...)\` / \`predict(...)\` / \`predict_proba(...)\` (scikit-learn style), \`Pipeline\`, \`X_train\`, \`y_train\`
        - training loops: \`loss.backward()\`, \`optimizer.step()\`, epochs, learning rates
        - saved model artefacts (\`model.pkl\`, \`joblib.dump\`, \`.pt\`, \`.onnx\`), feature engineering code
        - separate training scripts or notebooks versus inference/serving code
      `,
      2: md`
        Illustrative example (scikit-learn):

        ~~~python
        from sklearn.datasets import load_breast_cancer
        from sklearn.linear_model import LogisticRegression
        from sklearn.metrics import accuracy_score
        from sklearn.model_selection import train_test_split
        from sklearn.pipeline import make_pipeline
        from sklearn.preprocessing import StandardScaler

        X, y = load_breast_cancer(return_X_y=True)
        X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.2, random_state=0, stratify=y)

        model = make_pipeline(StandardScaler(), LogisticRegression(max_iter=1000))
        model.fit(X_train, y_train)            # the scaler is fitted on training data only
        accuracy_score(y_test, model.predict(X_test))
        ~~~
      `,
      3: md`
        Supervised learning in four choices:
        1. **Representation**: which features describe each example.
        2. **Model family** (hypothesis class): linear models, trees, ensembles, neural networks.
        3. **Loss function**: how wrong a prediction is (squared error, cross-entropy).
        4. **Optimiser**: how parameters are adjusted to reduce loss (closed form, gradient descent).

        The goal is **generalisation** to unseen data, checked on held-out data. Other paradigms:
        unsupervised learning (clustering, dimensionality reduction) and self-supervised learning
        (the basis of language and embedding models).
      `,
      4: md`
        Empirical risk minimisation:

        θ̂ = argmin_θ (1/n) Σᵢ L(f_θ(xᵢ), yᵢ) + λ·R(θ)

        Gradient descent update: θ ← θ − η·∇_θ L. For squared loss, expected error decomposes as
        E[(y − f̂(x))²] = Bias² + Variance + σ² (irreducible noise), the formal root of the
        under-/over-fitting trade-off.

        Prerequisites: vectors (feature vectors), probability basics.
      `,
      5: md`
        Expert considerations:
        - **Data beats algorithms**: label quality, coverage and leakage matter more than model choice.
        - **Baselines first**: a rule or linear model gives a reference point for any complex model.
        - **Metrics must reflect costs**: accuracy misleads on imbalanced classes; choose precision/recall,
          calibration or business metrics deliberately.
        - **Distribution shift**: production data drifts away from training data; monitor inputs and outcomes.
        - **Training/serving skew**: features computed differently online and offline silently break models.
        - **Reproducibility**: seeds, data versions and dependency versions.
        - **Not everything needs ML**: deterministic rules are cheaper and auditable when they suffice.
      `,
    },
    prerequisites: ['concept:vectors', 'concept:probability-basics'],
    related: [
      'concept:linear-regression',
      'concept:train-validation-test-split',
      'concept:overfitting-and-regularization',
      'concept:embeddings',
      'concept:large-language-models',
      'concept:dataframes',
    ],
    alternatives: [],
    misconceptions: [
      "A more complex model is always better; simpler models often generalise as well and are easier to maintain.",
      "High accuracy on the training data means the model works.",
      "ML models learn causes; they learn correlations present in the training data.",
    ],
    tradeoffs: [
      "Flexible models capture complex patterns but need more data and are harder to interpret.",
      "Learned behaviour adapts to data but is less predictable and auditable than hand-written rules.",
      "Frequent retraining keeps models fresh but adds pipeline complexity and risk of regressions.",
    ],
    failureModes: [
      "Data leakage (e.g. preprocessing fitted on all data) producing unrealistically good offline results.",
      "Silent degradation after deployment because input data drifted.",
      "Training/serving skew from features computed differently in production.",
    ],
    references: [
      { title: 'scikit-learn user guide', url: 'https://scikit-learn.org/stable/', kind: 'official' },
      { title: 'Google Machine Learning Crash Course', url: 'https://developers.google.com/machine-learning/crash-course', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:machine-learning-basics:1',
        prompt: 'Code fits a StandardScaler on the full dataset and then splits it into train and test sets. What is the problem?',
        options: [
          'Nothing; scaling is harmless',
          'Information from the test set leaks into preprocessing, making test results optimistic',
          'The model will not converge',
          'StandardScaler only works on test data',
        ],
        answerIndex: 1,
        explanation: 'Preprocessing must be fitted on training data only (e.g. inside a Pipeline) to keep the test set unseen.',
        depth: 2,
      },
      {
        id: 'check:machine-learning-basics:2',
        prompt: 'Empirical risk minimisation chooses parameters that minimise:',
        options: [
          'The loss on the test set',
          'The average loss on the training data (plus any regularisation term)',
          'The number of features',
          'The training time',
        ],
        answerIndex: 1,
        explanation: 'θ̂ = argmin (1/n) Σ L(f_θ(xᵢ), yᵢ) + λR(θ); held-out data then checks generalisation.',
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:train-validation-test-split',
    name: 'Train / validation / test split',
    aliases: ['train test split', 'holdout set', 'validation set', 'cross-validation', 'k-fold', 'data splitting'],
    category: 'ai-ml',
    summary:
      "Partitioning data into a training set (fit parameters), a validation set (choose models and hyperparameters) and a test set (final, unbiased estimate), so reported performance reflects unseen data.",
    depths: {
      0: md`
        Practice questions (training), a mock exam to decide how to study (validation), and the real
        exam you only sit once (test). If you peek at the real exam while studying, your score no
        longer tells you how well you learned.
      `,
      1: md`
        Typical roles: dataset preparation scripts, model-selection code, and evaluation reports in
        ML and LLM projects.

        How to recognise it in code:
        - \`train_test_split(X, y, test_size=0.2, random_state=42, stratify=y)\`
        - \`KFold\`, \`StratifiedKFold\`, \`GroupKFold\`, \`TimeSeriesSplit\`, \`cross_val_score\`, \`GridSearchCV\`
        - a \`split\` column with values like train/val/test, or date cutoffs (\`train < 2024-01-01 <= test\`)
        - files named \`train.jsonl\`, \`dev.jsonl\`, \`test.jsonl\`
      `,
      2: md`
        Illustrative example (60/20/20 split in two steps):

        ~~~python
        from sklearn.model_selection import GroupKFold, train_test_split

        X_tmp, X_test, y_tmp, y_test = train_test_split(
            X, y, test_size=0.2, random_state=42, stratify=y)
        X_train, X_val, y_train, y_val = train_test_split(
            X_tmp, y_tmp, test_size=0.25, random_state=42, stratify=y_tmp)   # 0.25 × 80% = 20%

        # When several rows belong to the same customer/document, split by group instead:
        cv = GroupKFold(n_splits=5)
        for train_idx, val_idx in cv.split(X, y, groups=customer_ids):
            ...
        ~~~
      `,
      3: md`
        Split strategies:
        - **Random** (optionally **stratified** to preserve class proportions)
        - **Grouped**: all rows of one user, patient or document go to the same split, preventing
          leakage through shared entities
        - **Temporal**: train on the past, validate/test on the future, matching how the model is used
        - **k-fold cross-validation**: rotate the validation fold to use data efficiently; **nested**
          cross-validation when hyperparameters are tuned too

        Preprocessing (scalers, encoders, vocabularies) must be fitted inside the training portion of each split.
      `,
      4: md`
        If the test set is used for no decision, the test error is an unbiased estimate of the
        generalisation error of the final model. Its uncertainty shrinks with test size: for accuracy p
        measured on n_test examples, SE ≈ √(p(1 − p)/n_test). k-fold cross-validation estimates error
        as (1/k) Σⱼ errⱼ over folds.

        Every time the test set influences a choice, part of it becomes training signal and the
        estimate becomes optimistic. Prerequisite: machine-learning basics.
      `,
      5: md`
        Expert considerations:
        - **Duplicates and near-duplicates** across splits (common with text chunks, augmented data or
          repeated records) inflate scores; deduplicate before splitting.
        - **Temporal leakage**: features computed with future information, or random splits of time series.
        - **Test-set reuse**: repeated evaluation while tuning overfits to the test set; keep a final
          untouched holdout.
        - **Small test sets** give noisy estimates; report confidence intervals.
        - **Benchmark contamination**: public LLM benchmarks may appear in model training data, so private
          held-out sets are more trustworthy.
      `,
    },
    prerequisites: ['concept:machine-learning-basics'],
    related: ['concept:overfitting-and-regularization', 'concept:llm-evaluation', 'concept:confidence-intervals', 'concept:ranking-metrics'],
    alternatives: [],
    misconceptions: [
      "A random split is always fine; grouped or temporal structure requires grouped or time-based splits.",
      "The validation set and the test set are interchangeable; tuning on a set makes it unusable as an unbiased test.",
      "Checking the test score repeatedly while tuning is harmless.",
    ],
    tradeoffs: [
      "Larger training sets improve the model; larger test sets give more precise estimates — data must be shared between them.",
      "Cross-validation uses data efficiently but multiplies training cost.",
      "Temporal splits mimic production but leave less recent data for training.",
    ],
    failureModes: [
      "Same customer, document or near-duplicate text in both train and test, inflating results.",
      "Fitting preprocessing on the full dataset before splitting (leakage).",
      "Using a randomly shuffled split for forecasting, so the model 'sees the future'.",
    ],
    references: [
      { title: 'scikit-learn: Cross-validation', url: 'https://scikit-learn.org/stable/modules/cross_validation.html', kind: 'official' },
      {
        title: 'sklearn.model_selection.train_test_split',
        url: 'https://scikit-learn.org/stable/modules/generated/sklearn.model_selection.train_test_split.html',
        kind: 'official',
      },
    ],
    checks: [
      {
        id: 'check:train-validation-test-split:1',
        prompt: 'You are building a model to forecast next month’s demand. Which split is most appropriate?',
        options: [
          'Random shuffle of all rows',
          'Temporal: train on earlier periods, test on later periods',
          'Split by product name alphabetically',
          'No split; use all data for training and testing',
        ],
        answerIndex: 1,
        explanation: 'A temporal split matches how the model will be used and avoids training on the future.',
        depth: 3,
      },
      {
        id: 'check:train-validation-test-split:2',
        prompt: 'A dataset has several rows per customer and is split randomly by row. Why might test accuracy be too optimistic?',
        options: [
          'Random splits always lower accuracy',
          'The model can memorise customer-specific patterns that also appear in the test rows; use a grouped split',
          'Customers dislike being tested',
          'Accuracy cannot be measured on grouped data',
        ],
        answerIndex: 1,
        explanation: 'Shared entities leak information across splits; GroupKFold or grouped holdouts prevent it.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:overfitting-and-regularization',
    name: 'Overfitting and regularisation',
    aliases: ['overfitting', 'underfitting', 'regularization', 'L1/L2 penalty', 'ridge', 'lasso', 'dropout', 'early stopping', 'bias-variance trade-off'],
    category: 'ai-ml',
    summary:
      "Overfitting is when a model fits noise in its training data and generalises poorly; regularisation (penalties, early stopping, dropout, simpler models, more data) constrains a model so it generalises better.",
    depths: {
      0: md`
        A student who memorises the answers to last year's practice questions scores perfectly on
        them but fails new questions. That is overfitting. Regularisation is like a teacher insisting
        on understanding the method rather than memorising answers.
      `,
      1: md`
        Typical signs and settings in a project:
        - a large gap between training and validation metrics (e.g. 99% vs 70%)
        - learning curves plotted per epoch, early-stopping callbacks (\`EarlyStopping(patience=...)\`)
        - penalties and constraints: \`Ridge(alpha=...)\`, \`Lasso\`, \`LogisticRegression(C=...)\` (C is the
          *inverse* regularisation strength), \`weight_decay\`, \`Dropout(p)\`, tree \`max_depth\`/\`min_samples_leaf\`
        - hyperparameter searches over these values on a validation set
      `,
      2: md`
        Illustrative example (choosing ridge strength on validation data):

        ~~~python
        from sklearn.linear_model import Ridge
        from sklearn.metrics import mean_squared_error
        from sklearn.pipeline import make_pipeline
        from sklearn.preprocessing import StandardScaler

        results = {}
        for alpha in [0.01, 0.1, 1, 10, 100]:
            model = make_pipeline(StandardScaler(), Ridge(alpha=alpha))   # scale so the penalty is fair
            model.fit(X_train, y_train)
            results[alpha] = (mean_squared_error(y_train, model.predict(X_train)),
                              mean_squared_error(y_val, model.predict(X_val)))
        best_alpha = min(results, key=lambda a: results[a][1])           # pick by validation error
        ~~~
      `,
      3: md`
        Mechanisms:
        - **L2 (ridge / weight decay)** shrinks all weights toward zero, smoothing the function
        - **L1 (lasso)** drives some weights exactly to zero, selecting features
        - **Early stopping** halts training when validation loss stops improving
        - **Dropout** randomly zeroes activations during training, discouraging co-adaptation
        - **Data augmentation**, **more data**, **simpler models** and **ensembling** all reduce variance

        Regularisation strength is a hyperparameter, chosen on validation data.
      `,
      4: md`
        Ridge regression: β̂ = argmin ‖y − Xβ‖² + λ‖β‖₂² = (XᵀX + λI)⁻¹Xᵀy.
        Lasso: β̂ = argmin ‖y − Xβ‖² + λ‖β‖₁ (no closed form; solved by coordinate descent).

        As λ → ∞, coefficients shrink toward 0 (higher bias, lower variance); λ = 0 recovers ordinary
        least squares. The bias–variance decomposition E[(y − f̂)²] = Bias² + Variance + σ² explains the
        classic U-shaped validation curve.

        Prerequisites: machine-learning basics, train/validation/test split.
      `,
      5: md`
        Expert considerations:
        - **Tune on validation, report on test**; tuning against the test set is itself overfitting.
        - **Feature scaling** matters for L1/L2 penalties, otherwise features are penalised unequally.
        - **Overparameterised models** (large neural networks) can show "double descent", where test
          error falls again beyond the interpolation point — the classic U-curve is not universal.
        - **Validation overfitting**: very large hyperparameter searches can overfit the validation set.
        - **Regularisation does not fix leakage** or distribution shift.
      `,
    },
    prerequisites: ['concept:machine-learning-basics', 'concept:train-validation-test-split'],
    related: ['concept:linear-regression', 'concept:llm-evaluation'],
    alternatives: [],
    misconceptions: [
      "Training for more epochs always helps; past a point validation performance gets worse.",
      "Regularisation always improves test performance; too much causes underfitting.",
      "Overfitting only happens with deep learning; any flexible model, even a high-degree polynomial, can overfit.",
    ],
    tradeoffs: [
      "Stronger regularisation lowers variance but raises bias.",
      "L1 yields sparse, interpretable models but can be unstable with correlated features; L2 is stable but keeps all features.",
      "Early stopping saves compute but depends on a noisy validation signal.",
    ],
    failureModes: [
      "Selecting hyperparameters on the test set and reporting an optimistic score.",
      "Unscaled features making the penalty effectively ignore some features and crush others.",
      "Over-regularised models that underfit and miss real signal.",
    ],
    references: [
      { title: 'scikit-learn: Linear models (ridge, lasso)', url: 'https://scikit-learn.org/stable/modules/linear_model.html', kind: 'official' },
      { title: 'Overfitting (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Overfitting', kind: 'reference' },
      { title: 'Regularization (mathematics) (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Regularization_(mathematics)', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:overfitting-and-regularization:1',
        prompt: 'A model scores 99% on training data and 70% on validation data. What is the most likely diagnosis?',
        options: ['Underfitting', 'Overfitting', 'A perfectly tuned model', 'A bug in the accuracy metric'],
        answerIndex: 1,
        explanation: 'A large train/validation gap indicates the model memorised training-specific patterns.',
        depth: 1,
      },
      {
        id: 'check:overfitting-and-regularization:2',
        prompt: 'In ridge regression, what happens to the coefficients as the penalty λ grows very large?',
        options: ['They grow without bound', 'They shrink toward zero', 'They become exactly the OLS solution', 'They become random'],
        answerIndex: 1,
        explanation: 'The λ‖β‖² term dominates, so the minimiser approaches β = 0 (high bias, low variance).',
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:two-tower-retrieval',
    name: 'Two-tower retrieval',
    aliases: ['dual encoder', 'bi-encoder', 'two-tower model', 'DSSM-style retrieval', 'candidate generation', 'dense passage retrieval'],
    category: 'ai-ml',
    summary:
      "A retrieval architecture with two neural encoders — one for queries or users, one for items or documents — trained so that relevant pairs have a high dot product (or cosine), which lets item vectors be precomputed and searched with ANN.",
    depths: {
      0: md`
        Two translators work for a shop. One turns what a customer wants into a point on a map; the
        other turns every product into a point on the same map. Good matches land close together, so
        finding products for a customer is just finding nearby points.
      `,
      1: md`
        Typical roles: candidate generation in recommender systems (first stage before ranking) and
        dense passage retrieval for search and RAG.

        How to recognise it in code:
        - two encoder modules (\`query_tower\`/\`item_tower\`, \`user_model\`/\`candidate_model\`, question/context encoders)
        - a score \`(q * d).sum(-1)\` or \`q @ items.T\` and an in-batch softmax / contrastive loss
        - an offline job exporting item embeddings into an ANN index; online code embedding only the query
        - libraries such as TensorFlow Recommenders' retrieval task, or DPR-style training code
      `,
      2: md`
        Illustrative example (PyTorch, in-batch negatives):

        ~~~python
        import torch
        import torch.nn as nn
        import torch.nn.functional as F

        class Tower(nn.Module):
            def __init__(self, in_dim: int, out_dim: int = 64):
                super().__init__()
                self.net = nn.Sequential(nn.Linear(in_dim, 128), nn.ReLU(), nn.Linear(128, out_dim))

            def forward(self, x: torch.Tensor) -> torch.Tensor:
                return F.normalize(self.net(x), dim=-1)

        user_tower, item_tower = Tower(in_dim=32), Tower(in_dim=48)
        u = user_tower(user_feats)            # (B, 64)
        v = item_tower(item_feats)            # (B, 64); row i is the item user i interacted with
        logits = u @ v.T / 0.05               # similarity of every user with every item in the batch
        loss = F.cross_entropy(logits, torch.arange(u.shape[0]))   # other rows act as negatives
        ~~~
      `,
      3: md`
        Training uses positive pairs (clicks, purchases, question–passage pairs) and negatives
        (in-batch, randomly sampled, or "hard" negatives that look relevant but are not). Serving:
        1. Offline, run the item tower over the catalogue and build an ANN index.
        2. Online, run the query/user tower once per request and retrieve the top-k items by ANN.
        3. Pass candidates to a richer ranking model (e.g. a cross-encoder or feature-rich ranker).

        Because the towers interact only through a final dot product, the model cannot use
        query–item feature crosses — the price paid for precomputation.
      `,
      4: md`
        Score: s(q, i) = ⟨f_θ(q), g_φ(i)⟩. With in-batch sampled softmax over batch B:

        P(i | q) = exp(s(q, i)/τ) / Σ_(j ∈ B) exp(s(q, j)/τ), loss = −log P(i⁺ | q)

        In-batch negatives over-represent popular items; a common correction subtracts the log of
        each item's sampling probability from its logit: s(q, i) − log Q(i) (Yi et al., "Sampling-Bias-
        Corrected Neural Modeling for Large Corpus Item Recommendations", RecSys 2019).

        Prerequisites: embeddings, vector search, machine-learning basics.
      `,
      5: md`
        Expert considerations:
        - **Limited expressiveness**: use two-tower models for recall, then rerank with a richer model.
        - **Version skew**: query and item towers must come from the same training run; updating one
          without re-embedding items breaks retrieval.
        - **Freshness and cold start**: new items need content features (not only ids) and timely indexing.
        - **Negative sampling** strongly shapes quality and popularity bias.
        - **Evaluation**: recall@k on held-out interactions with a temporal split; offline gains do not
          guarantee online gains.
      `,
    },
    prerequisites: ['concept:embeddings', 'concept:vector-search', 'concept:machine-learning-basics'],
    related: ['concept:approximate-nearest-neighbor', 'concept:reranking', 'concept:ranking-metrics', 'concept:dot-product'],
    alternatives: ['concept:lexical-search-bm25', 'concept:reranking'],
    misconceptions: [
      "The two-tower model is the final ranker; it is usually a fast candidate generator followed by a reranker.",
      "You can retrain the query tower alone without re-embedding items.",
      "In-batch negatives are unbiased random negatives; they are biased toward popular items.",
    ],
    tradeoffs: [
      "Precomputable item vectors and fast ANN retrieval versus no fine-grained query–item interactions.",
      "Harder negatives improve discrimination but can slow training and introduce false negatives.",
      "Frequent re-indexing keeps item embeddings fresh at higher compute cost.",
    ],
    failureModes: [
      "Query and item towers from different model versions producing incompatible vectors.",
      "Popularity bias making the system recommend the same popular items to everyone.",
      "New items never retrieved because their embeddings are missing or uninformative (cold start).",
    ],
    references: [
      { title: 'Dense Passage Retrieval for Open-Domain Question Answering (Karpukhin et al., 2020)', url: 'https://arxiv.org/abs/2004.04906', kind: 'reference' },
      { title: 'TensorFlow Recommenders', url: 'https://www.tensorflow.org/recommenders', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:two-tower-retrieval:1',
        prompt: 'Why can two-tower models retrieve from millions of items quickly?',
        options: [
          'They read every item together with the query at request time',
          'Item embeddings are precomputed offline, so serving only needs one query embedding plus an ANN search',
          'They only consider the 10 most popular items',
          'They use a SQL LIKE query',
        ],
        answerIndex: 1,
        explanation: 'Separate towers make item vectors independent of the query, enabling precomputation and ANN indexing.',
        depth: 3,
      },
      {
        id: 'check:two-tower-retrieval:2',
        prompt: 'A team retrains and deploys a new query tower but keeps the old item index. What happens?',
        options: [
          'Retrieval improves',
          'Retrieval quality can collapse because query vectors no longer live in the same space as the indexed item vectors',
          'Nothing changes',
          'Only latency increases',
        ],
        answerIndex: 1,
        explanation: 'Both towers are trained jointly; items must be re-embedded with the matching item tower.',
        depth: 5,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:ranking-metrics',
    name: 'Ranking metrics',
    aliases: ['recall@k', 'precision@k', 'MRR', 'nDCG', 'MAP', 'information retrieval evaluation', 'hit rate'],
    category: 'ai-ml',
    summary:
      "Metrics that evaluate ordered result lists against relevance judgements — precision@k, recall@k, MRR, MAP and nDCG — rewarding relevant items that appear near the top.",
    depths: {
      0: md`
        Grading a search engine: for a set of test questions you already know the right answers.
        Did the right answers appear on the first page? How close to the top? Ranking metrics turn
        those questions into numbers.
      `,
      1: md`
        Typical roles: offline evaluation of search, recommendation and RAG retrievers; comparing
        lexical-only vs hybrid retrieval; regression tests when changing chunking or models.

        How to recognise it in code:
        - functions like \`recall_at_k\`, \`precision_at_k\`, \`mrr\`, \`ndcg\`; \`sklearn.metrics.ndcg_score\`
        - libraries such as \`pytrec_eval\` or \`ranx\`; "qrels" (query relevance) files
        - evaluation loops comparing retrieved ids with gold ids per query, then averaging
      `,
      2: md`
        Illustrative example:

        ~~~python
        def recall_at_k(retrieved: list[str], relevant: set[str], k: int) -> float:
            return len(set(retrieved[:k]) & relevant) / len(relevant) if relevant else 0.0

        def reciprocal_rank(retrieved: list[str], relevant: set[str]) -> float:
            for i, doc in enumerate(retrieved, start=1):
                if doc in relevant:
                    return 1.0 / i
            return 0.0

        retrieved = ["d7", "d2", "d9", "d4", "d1"]
        relevant = {"d9", "d1", "d3", "d8"}
        recall_at_k(retrieved, relevant, 5)    # 2 of 4 relevant found -> 0.5
        reciprocal_rank(retrieved, relevant)   # first relevant at rank 3 -> 0.333...
        ~~~

        Average per-query values over the whole query set (and report how many queries were used).
      `,
      3: md`
        - Metrics are computed **per query** and then averaged (macro-average), so each query counts equally.
        - **Binary** relevance (relevant or not) suits recall/precision/MRR; **graded** relevance (0–3)
          suits nDCG.
        - The cutoff k should reflect use: for RAG, the number of passages placed in the prompt; for a
          search UI, what fits on the first screen.
        - Relevance judgements (qrels) are often incomplete; unjudged documents are usually treated as
          non-relevant, which can penalise new systems unfairly.
      `,
      4: md`
        For a query with relevant set Rel and ranking (d₁, d₂, …):

        - Precision@k = |Rel ∩ {d₁…d_k}| / k
        - Recall@k = |Rel ∩ {d₁…d_k}| / |Rel|
        - Reciprocal rank = 1 / (position of the first relevant document); MRR = mean over queries
        - DCG@k = Σᵢ₌₁..k (2^relᵢ − 1) / log₂(i + 1)  (a common variant uses relᵢ in the numerator)
        - nDCG@k = DCG@k / IDCG@k ∈ [0, 1], where IDCG is the DCG of the ideal ordering
        - Average precision = (1/|Rel|) Σ_k Precision@k · 1[d_k ∈ Rel]; MAP = mean over queries

        Prerequisite: descriptive statistics (averages and their variability).
      `,
      5: md`
        Expert considerations:
        - **Pick the metric for the job**: RAG retrievers care about recall@k (is the evidence in the
          prompt?); user-facing search cares about the top positions (MRR, nDCG).
        - **State the variant**: DCG gain formulas differ and give different numbers.
        - **Averages hide failures**: inspect per-segment and worst-case queries.
        - **Uncertainty**: small query sets give wide confidence intervals; compare systems with paired
          tests on the same queries.
        - **Offline ≠ online**: click-derived labels carry position bias; validate important changes online.
      `,
    },
    prerequisites: ['concept:descriptive-statistics'],
    related: [
      'concept:llm-evaluation',
      'concept:reranking',
      'concept:hybrid-search',
      'concept:two-tower-retrieval',
      'concept:reciprocal-rank-fusion',
    ],
    alternatives: [],
    misconceptions: [
      "Precision@k and recall@k measure the same thing; precision divides by k, recall by the number of relevant documents.",
      "nDCG values are comparable across different datasets and judgement sets.",
      "MRR rewards finding all relevant results; it only looks at the first relevant one.",
    ],
    tradeoffs: [
      "Simple binary metrics are easy to explain; graded metrics (nDCG) capture degrees of relevance but need richer labels.",
      "Small k focuses on what users see first; larger k reflects recall for downstream stages like reranking.",
      "Offline metrics are cheap and repeatable but may not predict online user behaviour.",
    ],
    failureModes: [
      "Incomplete relevance labels penalising a new retriever that finds relevant but unjudged documents.",
      "Reporting a single averaged number that hides a category of queries that always fails.",
      "Comparing nDCG values computed with different gain formulas or cutoffs.",
    ],
    references: [
      { title: 'sklearn.metrics.ndcg_score', url: 'https://scikit-learn.org/stable/modules/generated/sklearn.metrics.ndcg_score.html', kind: 'official' },
      { title: 'Evaluation measures (information retrieval) (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Evaluation_measures_(information_retrieval)', kind: 'reference' },
      { title: 'Discounted cumulative gain (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Discounted_cumulative_gain', kind: 'reference' },
    ],
    checks: [
      {
        id: 'check:ranking-metrics:1',
        prompt: 'The first relevant document for a query appears at rank 3. What is the reciprocal rank?',
        options: ['3', '1/3', '0.3', '1'],
        answerIndex: 1,
        explanation: 'Reciprocal rank = 1 / position of the first relevant result = 1/3.',
        depth: 2,
      },
      {
        id: 'check:ranking-metrics:2',
        prompt: 'A query has 4 relevant documents and 2 of them appear in the top 5 results. What are recall@5 and precision@5?',
        options: ['0.5 and 0.4', '0.4 and 0.5', '0.5 and 0.5', '2 and 5'],
        answerIndex: 0,
        explanation: 'Recall@5 = 2/4 = 0.5; precision@5 = 2/5 = 0.4.',
        depth: 4,
      },
    ],
  }),

  // ---------------------------------------------------------------------------
  card({
    id: 'concept:llm-evaluation',
    name: 'LLM evaluation',
    aliases: ['evals', 'LLM evals', 'LLM-as-a-judge', 'golden dataset', 'RAG evaluation', 'faithfulness', 'regression evals'],
    category: 'ai-ml',
    summary:
      "Systematically measuring the quality, safety and cost of LLM-based features with representative test sets, appropriate metrics (exact checks, rubric or model-graded scoring, retrieval metrics, human review) and regression tracking across versions.",
    depths: {
      0: md`
        Like setting an exam for your AI feature: write questions with answer keys, let the system
        answer, score the answers — and give the same exam again whenever you change something, so
        you know whether the change helped or hurt.
      `,
      1: md`
        Typical roles: evaluation scripts in CI, "golden" datasets of questions and expected answers,
        judge prompts that grade outputs against a rubric, and dashboards comparing model or prompt
        versions.

        How to recognise it in code:
        - folders like \`evals/\`, files such as \`golden.jsonl\` with fields like \`question\`, \`expected\`, \`gold_ids\`
        - scoring functions (exact match, F1, \`recall_at_k\`), judge prompts and rubric files
        - frameworks such as promptfoo, ragas, DeepEval, LangSmith or provider eval tooling
        - pass-rate thresholds that fail a build
      `,
      2: md`
        Illustrative example (minimal harness: deterministic checks first, with sample size reported):

        ~~~python
        import json, math

        def run_eval(path: str, system) -> dict:
            cases = [json.loads(line) for line in open(path, encoding="utf-8")]
            passed = 0
            for case in cases:
                out = system(case["question"])                       # returns {"answer", "sources"}
                exact = out["answer"].strip().lower() == case["expected"].strip().lower()
                cited = set(case["gold_ids"]) <= set(out["sources"])  # evidence retrieved?
                passed += exact and cited
            n = len(cases)
            p = passed / n
            half_width = 1.96 * math.sqrt(p * (1 - p) / n)          # rough 95% interval
            return {"n": n, "pass_rate": p, "ci95": (p - half_width, p + half_width)}
        ~~~

        Report only results that were actually run, with the dataset version and model id.
      `,
      3: md`
        Building blocks:
        - **Dataset**: representative and edge-case inputs, versioned, with a held-out portion not used for tuning
        - **Metrics**, cheapest and most objective first: exact/regex/schema checks → reference-based
          scores → **model-graded** rubric scoring → human review of samples
        - **RAG specifics**: evaluate retrieval (recall@k of gold evidence) separately from generation
          (faithfulness to sources, answer correctness)
        - **Agents**: outcome success plus trajectory checks (tool use, intermediate claims)
        - **Comparison**: run old and new versions on the same items; repeat runs to account for non-determinism
      `,
      4: md`
        Pass rate p̂ = s/n with an approximate 95% interval p̂ ± 1.96·√(p̂(1 − p̂)/n) (the Wilson interval
        behaves better near 0 or 1). Comparing two systems on the same items is a **paired** design: for
        binary outcomes, McNemar's test uses only the discordant items. Agreement between an LLM judge
        and humans can be summarised with Cohen's κ = (p_o − p_e)/(1 − p_e), where p_o is observed
        agreement and p_e agreement expected by chance.

        Prerequisites: large language models, train/validation/test split. Related: confidence intervals,
        hypothesis testing, ranking metrics.
      `,
      5: md`
        Expert considerations:
        - **Small n, wide intervals**: with 50 cases at 80%, the 95% interval is roughly ±11 points, so a
          4-point difference is not evidence of improvement.
        - **Judge biases**: model graders have documented position, verbosity and self-preference biases
          (e.g. Zheng et al., 2023); validate judges against human labels and randomise answer order.
        - **Overfitting to the eval set** and **benchmark contamination** inflate scores; keep a private holdout.
        - **Metric validity**: make sure the metric tracks what users value; complement with human review.
        - **Cost**: model-graded evals cost tokens; cache outputs and sample wisely.
        - **Honesty**: never report metrics that were not measured; label estimates and sample sizes.
      `,
    },
    prerequisites: ['concept:large-language-models', 'concept:train-validation-test-split'],
    related: [
      'concept:ranking-metrics',
      'concept:confidence-intervals',
      'concept:hypothesis-testing',
      'concept:retrieval-augmented-generation',
      'concept:unit-testing',
      'concept:prompt-engineering',
    ],
    alternatives: [],
    misconceptions: [
      "Trying a few prompts by hand is an evaluation; anecdotes do not detect regressions reliably.",
      "LLM-as-a-judge scores are objective; judges have biases and must be validated against humans.",
      "A high public benchmark score means the model is good for my application.",
    ],
    tradeoffs: [
      "Deterministic checks are cheap and reproducible but cover only some qualities; model-graded and human evaluation cover more at higher cost and variance.",
      "Larger eval sets give tighter estimates but cost more to build, label and run.",
      "Running evals on every change catches regressions early but adds CI time and token spend.",
    ],
    failureModes: [
      "Eval set leaking into prompts or fine-tuning data, inflating scores.",
      "Declaring a winner from a small, noisy difference without uncertainty estimates.",
      "Judge prompt drift or judge model changes silently shifting scores between runs.",
    ],
    references: [
      ANTHROPIC_DOCS,
      { title: 'Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena (Zheng et al., 2023)', url: 'https://arxiv.org/abs/2306.05685', kind: 'reference' },
      { title: 'scikit-learn: Metrics and scoring', url: 'https://scikit-learn.org/stable/modules/model_evaluation.html', kind: 'official' },
    ],
    checks: [
      {
        id: 'check:llm-evaluation:1',
        prompt: 'What is the best first step when building evaluation for a RAG feature?',
        options: [
          'Ask a model to rate itself after each answer',
          'Create a versioned set of representative questions with expected answers and gold evidence, then score retrieval and answers separately',
          'Count how many users opened the feature',
          'Measure response length',
        ],
        answerIndex: 1,
        explanation: 'A fixed, labelled dataset enables repeatable measurement and stage-wise diagnosis.',
        depth: 1,
      },
      {
        id: 'check:llm-evaluation:2',
        prompt: 'Version A passes 40/50 cases (80%) and version B 42/50 (84%). What is the most defensible conclusion?',
        options: [
          'B is clearly better',
          'The difference is within the noise for n = 50 (95% intervals are about ±11 points); more cases or a paired analysis is needed',
          'A is better because it was first',
          'Both versions are broken',
        ],
        answerIndex: 1,
        explanation: 'SE ≈ √(0.8·0.2/50) ≈ 0.057, so the 95% interval is about ±0.11 — far wider than the 4-point gap.',
        depth: 4,
      },
    ],
  }),
];

// =============================================================================
// Export
// =============================================================================

export const aiMlConcepts: Concept[] = [...llmConcepts, ...retrievalConcepts, ...mlConcepts];

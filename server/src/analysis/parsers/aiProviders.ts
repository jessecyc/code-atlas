/**
 * Which packages talk to an AI model, and which of their calls do.
 *
 * A call counts only when its receiver was created from one of these packages (aiCalls.ts follows it there). A function
 * that happens to be called `stream` or `invoke` is never enough. LangChain and LangGraph are libraries, not services:
 * only their model classes, which belong to one provider's package, lead to a provider.
 */

export interface AiPackage {
  provider: string;
  /** calls that ask a model, as written after the client: "messages.create" */
  operations: RegExp;
  /** the model runs on this computer */
  local?: boolean;
}

const ANTHROPIC = /^(beta\.)?messages\.(batches\.create|create|stream|parse|toolRunner|tool_runner)$/;
const OPENAI = /^(beta\.)?(chat\.completions|completions|embeddings|responses|images|moderations|audio\.(speech|transcriptions|translations))\.(create|parse|stream|generate|edit)$/;
const CHAT_MODEL = /^(invoke|ainvoke|stream|astream|batch|abatch|generate|agenerate|predict|embedQuery|embedDocuments|embed_query|embed_documents|aembed_query|aembed_documents)$/;

const PACKAGES: Record<string, AiPackage> = {
  // JavaScript
  '@anthropic-ai/sdk': { provider: 'anthropic', operations: ANTHROPIC },
  '@anthropic-ai/bedrock-sdk': { provider: 'anthropic', operations: ANTHROPIC },
  '@anthropic-ai/vertex-sdk': { provider: 'anthropic', operations: ANTHROPIC },
  openai: { provider: 'openai', operations: OPENAI },
  'groq-sdk': { provider: 'groq', operations: OPENAI },
  'together-ai': { provider: 'together', operations: OPENAI },
  '@mistralai/mistralai': { provider: 'mistral', operations: /^(chat|embeddings|fim|agents)\.(complete|stream|create)$/ },
  '@google/generative-ai': { provider: 'google', operations: /^(generateContent|generateContentStream|embedContent|sendMessage|sendMessageStream)$/ },
  '@google/genai': { provider: 'google', operations: /^models\.(generateContent|generateContentStream|embedContent|generateImages)$/ },
  'cohere-ai': { provider: 'cohere', operations: /^(v2\.)?(chat|chatStream|embed|rerank|generate)$/ },
  '@huggingface/inference': { provider: 'huggingface', operations: /^(textGeneration|textGenerationStream|featureExtraction|chatCompletion|chatCompletionStream|textClassification|summarization)$/ },
  ollama: { provider: 'ollama', operations: /^(chat|generate|embed|embeddings)$/, local: true },
  replicate: { provider: 'replicate', operations: /^(run|stream|predictions\.create)$/ },
  '@langchain/anthropic': { provider: 'anthropic', operations: CHAT_MODEL },
  '@langchain/openai': { provider: 'openai', operations: CHAT_MODEL },
  '@langchain/google-genai': { provider: 'google', operations: CHAT_MODEL },
  '@langchain/mistralai': { provider: 'mistral', operations: CHAT_MODEL },
  '@langchain/cohere': { provider: 'cohere', operations: CHAT_MODEL },
  '@langchain/groq': { provider: 'groq', operations: CHAT_MODEL },
  '@langchain/ollama': { provider: 'ollama', operations: CHAT_MODEL, local: true },
  // Python
  anthropic: { provider: 'anthropic', operations: ANTHROPIC },
  groq: { provider: 'groq', operations: OPENAI },
  together: { provider: 'together', operations: OPENAI },
  mistralai: { provider: 'mistral', operations: /^(chat|embeddings|fim|agents)\.(complete|stream|create|complete_async|stream_async)$/ },
  cohere: { provider: 'cohere', operations: /^(v2\.)?(chat|chat_stream|embed|rerank|generate)$/ },
  'google.generativeai': { provider: 'google', operations: /^(generate_content|generate_content_async|embed_content|send_message|send_message_async)$/ },
  'google.genai': { provider: 'google', operations: /^(aio\.)?(models\.(generate_content|generate_content_stream|embed_content)|send_message)$/ },
  vertexai: { provider: 'google', operations: /^(generate_content|generate_content_async|predict|send_message)$/ },
  huggingface_hub: { provider: 'huggingface', operations: /^(text_generation|chat_completion|chat\.completions\.create|feature_extraction|text_classification|summarization)$/ },
  litellm: { provider: 'other', operations: /^(completion|acompletion|embedding|aembedding)$/ },
  langchain_anthropic: { provider: 'anthropic', operations: CHAT_MODEL },
  langchain_openai: { provider: 'openai', operations: CHAT_MODEL },
  langchain_google_genai: { provider: 'google', operations: CHAT_MODEL },
  langchain_mistralai: { provider: 'mistral', operations: CHAT_MODEL },
  langchain_cohere: { provider: 'cohere', operations: CHAT_MODEL },
  langchain_groq: { provider: 'groq', operations: CHAT_MODEL },
  langchain_ollama: { provider: 'ollama', operations: CHAT_MODEL, local: true },
  langchain_huggingface: { provider: 'huggingface', operations: CHAT_MODEL },
  sentence_transformers: { provider: 'sentence-transformers', operations: /^(SentenceTransformer|CrossEncoder|encode|encode_query|encode_document|predict|rank)$/, local: true },
  transformers: { provider: 'huggingface', operations: /^(pipeline|from_pretrained|generate)$/, local: true },
  fastembed: { provider: 'fastembed', operations: /^(embed|passage_embed|query_embed|rerank)$/, local: true },
};

/** Functions of the Vercel AI SDK; the provider is the one whose model they are given. */
const AI_SDK_FUNCTIONS = /^(generateText|streamText|generateObject|streamObject|embed|embedMany)$/;
const IMPORTED_FUNCTION = /^(litellm\.(completion|acompletion|embedding|aembedding)|transformers\.pipeline|sentence_transformers\.(SentenceTransformer|CrossEncoder))$/;
const AI_SDK_PROVIDER = /^@ai-sdk\/([a-z]+)/;

const OPERATIONS = [...new Set(Object.values(PACKAGES).map((p) => p.operations))];

/** Servers of the providers, for requests sent without their package. */
const HOSTS: [RegExp, string][] = [
  [/(^|\.)anthropic\.com$/, 'anthropic'],
  [/(^|\.)openai\.com$/, 'openai'],
  [/^generativelanguage\.googleapis\.com$/, 'google'],
  [/^api\.cohere\.(ai|com)$/, 'cohere'],
  [/^api\.mistral\.ai$/, 'mistral'],
  [/^api\.groq\.com$/, 'groq'],
  [/^(api-inference|router)\.huggingface\.co$/, 'huggingface'],
];

/** The longest end of a callee that is written like a request to a model ("client.beta.messages.stream" -> "beta.messages.stream"). */
export function aiOperation(callee: string): string | null {
  const segments = callee.split('.');
  for (let i = 1; i < segments.length; i++) {
    const end = segments.slice(i).join('.');
    if (OPERATIONS.some((o) => o.test(end))) return end;
  }
  return null;
}

/** Functions imported by name that ask a model themselves: `generateText({ model })`. */
export function isAiFunction(pkg: string, imported: string): boolean {
  if (pkg === 'ai') return AI_SDK_FUNCTIONS.test(imported);
  return IMPORTED_FUNCTION.test(`${pkg}.${imported}`);
}

export function aiPackage(pkg: string): AiPackage | null {
  if (pkg === 'ai') return { provider: 'other', operations: AI_SDK_FUNCTIONS };
  const sdk = AI_SDK_PROVIDER.exec(pkg);
  if (sdk) return { provider: sdk[1] === 'google' || sdk[1] === 'vertex' ? 'google' : sdk[1], operations: AI_SDK_FUNCTIONS };
  return PACKAGES[pkg] ?? null;
}

export function aiProviderOfHost(url: string): string | null {
  const host = /^https?:\/\/([^/:?#${]+)/i.exec(url)?.[1].toLowerCase();
  return host ? HOSTS.find(([re]) => re.test(host))?.[1] ?? null : null;
}

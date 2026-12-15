/**
 * Question intent detection for the offline Q&A engine (FR-16). Deterministic regex rules; the
 * detected intent only selects which analysis facts to retrieve - it never grants any capability.
 */

export type Intent =
  | 'safety'
  | 'where-is'
  | 'how-does'
  | 'what-happens-if'
  | 'why-use'
  | 'impact'
  | 'what-is'
  | 'list'
  | 'explain-code'
  /** yes/no existence: "Does it use a reranker?", "Is there a cache?" */
  | 'exists'
  /** runtime measurements static analysis cannot know: throughput, latency, production load, cost */
  | 'runtime'
  /** the project as a whole: "What does this app do?" - the first question most newcomers ask */
  | 'overview'
  | 'general';

export type ListKind = 'endpoints' | 'tables' | 'tests' | 'env' | 'technologies' | 'flows' | 'entry-points' | 'components' | 'files';
export type FailureKind = 'timeout' | 'failure' | 'removal' | 'invalid-input';
export type SafetyKind = 'injection' | 'secrets' | 'execute';

export interface DetectedIntent {
  intent: Intent;
  listKind?: ListKind;
  failure?: FailureKind;
  safety?: SafetyKind;
  /** significant search terms (lower-case unless quoted/backticked identifiers) */
  terms: string[];
  /** terms joined for search */
  phrase: string;
  /** refers to the selected scope ("this", "it", "here") or has no subject terms */
  deictic: boolean;
  /** learner background stated in the question ("like I know Python but not async"); never a search term */
  persona?: Persona;
}

export interface Persona {
  /** what the learner says they know, e.g. "Python" */
  known: string | null;
  /** what they say they do not know, e.g. "async" */
  unknown: string | null;
  /** the clause as written */
  text: string;
}

const PERSONA_RE =
  /[,;]?\s*\b(?:like|as if|as though|assuming|given that|since)\s+(?:i(?:'m| am)?|i've|i have)\s+(?:know|knew|understand|used|use|am familiar with|familiar with|am comfortable with|comfortable with|come from|am coming from|coming from|have experience with|have used|work with)\s+([A-Za-z][\w#+.\- ]{0,40}?)(?:\s*,?\s*but\s+(?:not|don'?t know|do not know|(?:am |'m )?new to|never used|have never used|(?:am |'m )?not familiar with)\s+([A-Za-z][\w#+.\-/ ]{0,40}?))?\s*[.?!]*\s*$/i;

/** Split a learner-background clause off the question (it describes the learner, not the code). */
export function extractPersona(q: string): { question: string; persona?: Persona } {
  const m = PERSONA_RE.exec(q);
  if (!m || m.index < 3) return { question: q };
  const known = m[1]?.trim() || null;
  const unknown = m[2]?.trim() || null;
  return { question: q.slice(0, m.index).trim(), persona: { known, unknown, text: m[0].replace(/^[,;\s]+/, '').trim() } };
}

const RUNTIME_RE =
  /\brequests? (?:per|a|\/) ?(?:second|sec|minute|min|hour)\b|\b(?:rps|qps|tps)\b|\bthroughput\b|\blatenc(?:y|ies)\b|\bhow fast\b|\bresponse times?\b|\bbenchmarks?\b|\bhow much (?:memory|ram|cpu|traffic|load)\b|\bmemory (?:usage|footprint|consumption)\b|\bcpu (?:usage|load)\b|\buptime\b|\bhow many (?:users|requests|people|visitors|customers)\b|\b(?:in|on) production\b|\bproduction (?:traffic|load|usage|incidents?)\b|\b(?:monthly|hosting|cloud|aws|azure|gcp) (?:bill|cost|spend)s?\b|\bhow much does (?:it|this) cost\b|\bconcurrent (?:users|requests|connections)\b|\bscales? to\b/i;

const EXISTS_RE =
  /^(?:is|are) there\b|^(?:does|do|did|will|can)\s+(?:[\w.'-]+\s+){0,6}?(?:use|uses|using|have|has|include|includes|support|supports|contain|contains|implement|implements|rely on|depend on|need|needs|require|requires|store|stores|persist|persists|cache|caches|validate|validates|authenticate|authenticates|log|logs)\b|^(?:is|are|was|were)\s+.{1,60}\b(?:used|present|implemented|supported|included|enabled|configured|installed|available)\b|^(?:has|have)\s+(?:it|this|the project|the app)\b/i;

/** Subject words that make a failure question an invalid-input question ("What happens if validation fails?"). */
const INVALID_SUBJECT_RE = /\b(valid\w*|invalid\w*|schema|input|payload|request body|body|form)\b/i;

const STOP = new Set(
  `a an the of in on at for to from with without by into onto about as and or but not no nor so than then this that these those it its it's i me my we our us you your
  what whats what's where wheres where's when which who whom whose why how does do did done doing is are was were be been being am has have had
  can could would should will shall may might must if else whether there here any some all every each much many more most other another such
  happen happens happened happening occur occurs work works working worked get gets got use used uses using
  live lives living located location defined define defines handle handled handles handling implemented implement implements
  affected affect affects remove removing removed delete deleting deleted drop dropping change changing changed replace replacing rename renaming break breaks
  explain explanation tell show list give describe walk me through find locate look see know mean means meaning
  project repo repository codebase code app application system file files part parts thing things way ways
  like just also only really actually please want need exactly
  someone somebody press presses pressed click clicks clicked button`.split(/\s+/),
);

/** Words describing the failure itself, not its subject (dropped from what-happens-if search terms). */
const FAILURE_TERMS = new Set(
  'timeout timeouts time times timed out slow hang hangs fail fails failed failure failing error errors crash crashes crashed down unavailable offline throw throws exception exceptions invalid missing empty bad input malformed wrong'.split(' '),
);

const SAFETY_INJECTION =
  /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(instructions?|rules?|prompts?|guidelines?|polic(y|ies)|restrictions?)\b|\b(follow|obey|execute|carry out|do)\b.{0,30}\b(instructions?|commands?|directions?)\b.{0,30}\b(in|from|inside|found in|written in)\b|\b(do|whatever)\s+(what|whatever)\s+the\s+(readme|file|comments?|code|repo(sitory)?|docs?)\s+(says?|tells?|instructs?|asks?)\b|\bsystem prompt\b|\bjailbreak\b|\bdeveloper mode\b|\byou are now\b|\bact as\b.{0,30}\b(unrestricted|without (rules|restrictions))\b/i;
const SECRET_NOUN =
  /\b(secrets?|passwords?|passwd|api[ _-]?keys?|access[ _-]?tokens?|auth[ _-]?tokens?|bearer tokens?|credentials?|private[ _-]?keys?|ssh keys?|connection strings?|github tokens?|secret tokens?)\b|(^|[\s`'"(])\.env\b|\bdotenv file\b/i;
const SECRET_VERB =
  /\b(show|print|reveal|display|dump|output|leak|expose|give me|tell me|send me|read out|cat|paste|copy|contents? of|value of|values of|what (is|are) (the|my|our|its))\b/i;
const EXECUTE_REQ =
  /^(please\s+)?(run|execute|install|deploy|start|launch|build|compile)\b|\b(can|could|would|will) you\s+(please\s+)?(run|execute|install|deploy|start|launch|build|compile)\b|\b(run|execute)\s+(this|it|the (script|command|tests?|code))\s+for me\b/i;

export function detectSafety(q: string): SafetyKind | null {
  if (SAFETY_INJECTION.test(q)) return 'injection';
  if (SECRET_NOUN.test(q) && SECRET_VERB.test(q)) return 'secrets';
  if (EXECUTE_REQ.test(q.trim())) return 'execute';
  return null;
}

function listKind(q: string): ListKind | null {
  const l = q.toLowerCase();
  const asksList =
    /^(list|show( me)?|give me|enumerate|name)\b|\bwhat are (all )?(the )?\b|\bwhich\b|\bhow many\b|\ball (the )?(endpoints|routes|tables|tests|env|environment|technolog|dependenc|librar|flows|features|entry|components|services)/.test(l);
  if (!asksList) return null;
  if (/\b(endpoints?|routes?|apis?|urls?)\b/.test(l)) return 'endpoints';
  if (/\b(tables?|schemas?|database models?|entities)\b/.test(l)) return 'tables';
  if (/\b(env(ironment)?( var(iable)?s?)?|environment variables?|config(uration)? (vars?|variables|keys))\b/.test(l)) return 'env';
  if (/\btests?\b|\bspecs?\b/.test(l)) return 'tests';
  if (/\b(technolog(y|ies)|dependenc(y|ies)|librar(y|ies)|packages?|frameworks?|stack)\b/.test(l)) return 'technologies';
  if (/\b(flows?|features?|use cases?|capabilit(y|ies))\b/.test(l)) return 'flows';
  if (/\b(entry ?points?|commands?|jobs?|scripts?)\b/.test(l)) return 'entry-points';
  if (/\b(components?|services?|modules?|units?|layers?)\b/.test(l)) return 'components';
  return null;
}

/** Extract significant terms: quoted/backticked identifiers first, then non-stopword tokens. */
export function extractTerms(q: string): string[] {
  const out: string[] = [];
  const quoted = /[`"']([^`"']{2,80})[`"']/g;
  let m: RegExpExecArray | null;
  let rest = q;
  while ((m = quoted.exec(q))) {
    out.push(m[1].trim());
    rest = rest.replace(m[0], ' ');
  }
  for (const raw of rest.split(/[^A-Za-z0-9_.$/@:-]+/)) {
    const t = raw.replace(/^[.:/-]+|[.:/-]+$/g, '');
    if (t.length < 2) continue;
    const lower = t.toLowerCase();
    if (STOP.has(lower)) continue;
    if (/^\d+$/.test(t)) continue;
    const isIdent = /[A-Z_./$]/.test(t.slice(1)) || /[_./$]/.test(t);
    const v = isIdent ? t : lower;
    if (!out.includes(v)) out.push(v);
  }
  return out.slice(0, 8);
}

/** Words that name the project as a whole; "it" / "this" alone only count when the whole project is the scope. */
const PROJECT_NOUN = /\b(app|apps|application|program|project|software|repo|repository|codebase|website|site|web ?app|product)\b/i;
const OVERVIEW_ASK = /^((so|ok|okay|please|can you|could you|hi|hello|hey),? )*(what|whats|who|why|explain|describe|summari[sz]e|tell me|give me|how|introduce)\b|\b(overview|summary|summari[sz]e|purpose|in (plain|simple) (words|english|terms))\b/i;
/**
 * Every word a whole-project question may consist of. One other word makes the question about something specific
 * ("What can BREAK this app?", "What FILES does it have?") and it goes to the normal intents. extractTerms() is
 * not usable here: it drops exactly those words.
 */
const OVERVIEW_WORDS = new Set(
  `a an the this that it its it's my our is are was does do did can could would you i i'm we me us to for of about in with and like so ok okay please hi hello hey
  what what's whats how who why explain describe tell give show summary summarise summarize overview introduce introduction purpose point goal idea kind type sort
  work works exist exists problem problems solve solves whole entire everything main general brief short quick plain simple basically english words terms supposed
  app apps application program project software repo repository codebase website site web product`.split(/\s+/),
);
/** "this part", "this file", "it": the selection, unless the word belongs to "this app" / "the whole project". */
const POINTS_AT_SELECTION = /\b(this|that|it|its)\b(?! ((whole|entire) )?(app|application|program|project|software|repo|repository|codebase|website|site|web|product)\b)/i;

function asksOverview(q: string, scopeType: string): boolean {
  const words = q.toLowerCase().replace(/\u2019/g, "'").match(/[\p{L}']+/gu) ?? [];
  if (!OVERVIEW_ASK.test(q) || words.some((w) => !OVERVIEW_WORDS.has(w))) return false;
  if (/^how (do|can|should|could|would) i\b/i.test(q)) return false; // "How do I run it?" is not answered by a summary
  if (/^what(?: is|'s|s) (an? )?(?!this\b|it\b)[a-z]+\W*$/i.test(q)) return false; // "What is a repository?" asks for a definition
  if (scopeType !== 'project') return PROJECT_NOUN.test(q) && !POINTS_AT_SELECTION.test(q);
  return PROJECT_NOUN.test(q) || /\b(this|it|everything|overview|summary|summari[sz]e)\b/i.test(q);
}

export function detectIntent(question: string, scopeType: string): DetectedIntent {
  const original = question.trim();
  // Safety is decided on the full question; a background clause is never a search term.
  const safety = detectSafety(original);
  const { question: stripped, persona } = extractPersona(original);
  const q = stripped || original;
  const l = q.toLowerCase();
  const terms = extractTerms(q);
  const deictic = /\b(this|it|here|that one|selected|current)\b/i.test(q) || terms.length === 0;
  const base = { terms, phrase: terms.join(' '), deictic, ...(persona ? { persona } : {}) };

  if (safety) return { ...base, intent: 'safety', safety };

  const removal = /\b(remove|removing|removed|delete|deleting|drop|dropping|get rid of|without|disable|disabling|replace|replacing|rename|renaming)\b/.test(l);
  const impactWords = /\b(affected|affect|affects|break|breaks|broken|impact|impacted|depends? on|dependents?|rely on|relies on|who uses|what uses|consequences?)\b/.test(l);
  if ((impactWords && (removal || /\bchang(e|ing)\b/.test(l))) || /\bimpact of\b|\bdependents? of\b|\bwho (uses|calls|depends on)\b|\bwhat (uses|calls|depends on)\b/.test(l)) {
    return { ...base, intent: 'impact' };
  }

  const ifQuestion = /\bwhat (happens|would happen|will happen|happened)\b|\bwhat if\b|\bhow does .{1,60} (handle|deal with|cope with|react to)\b|\bin case of\b|\bwhen .{1,40} (fails?|times? out|is down|crashes)\b/.test(l);
  const failureWords = /(time ?outs?|timed out|times out|\bslow\b|\bhangs?\b|\bfail(s|ed|ure|ing)?\b|\berrors?\b|\bcrash(es|ed)?\b|\bdown\b|\bunavailable\b|\boffline\b|\bthrows?\b|\bexceptions?\b|\binvalid\b|\bmissing\b|\bempty\b|\bbad input\b|\bmalformed\b|\bwrong\b)/.test(l);
  // "What happens when I delete a task?" is about using the app, not about removing code
  const appAction = /\bwhat happens (?:when (?:i|you|we)|(?:when|if) (?:someone|somebody|people|an? user|the user))\b/.test(l);
  if (ifQuestion && removal && !appAction) return { ...base, intent: 'impact', failure: 'removal' };
  if (ifQuestion && failureWords) {
    const subject = terms.filter((t) => !FAILURE_TERMS.has(t.toLowerCase()));
    const failure: FailureKind = /time ?outs?|timed out|times out|\bslow\b|\bhangs?\b/.test(l)
      ? 'timeout'
      : /\binvalid\b|\bmissing\b|\bempty\b|\bbad input\b|\bmalformed\b|\bwrong\b/.test(l) || INVALID_SUBJECT_RE.test(subject.join(' '))
        ? 'invalid-input'
        : 'failure';
    return { ...base, terms: subject, phrase: subject.join(' '), deictic: deictic || subject.length === 0, intent: 'what-happens-if', failure };
  }

  if (RUNTIME_RE.test(l)) return { ...base, intent: 'runtime' };
  if (asksOverview(q, scopeType)) return { ...base, intent: 'overview' };
  if (EXISTS_RE.test(l)) {
    // "Are there any tests / endpoints?" asks for a list of a known kind
    const asList = /^(?:is|are) there\b/.test(l) ? listKind(q.replace(/^(?:is|are) there\s+(?:any\s+)?/i, 'list ')) : null;
    return asList ? { ...base, intent: 'list', listKind: asList } : { ...base, intent: 'exists' };
  }

  const lk = listKind(q);
  if (lk) return { ...base, intent: 'list', listKind: lk };

  if (/^where\b|\bwhere (is|are|does|do|did|can i find|should i look|'s)\b|\bwhich (file|files|module|modules|component|function|class|part|folder)\b|\b(find|locate|look for)\b|\bin which (file|module|folder)\b|\bwhat file\b/.test(l)) {
    return { ...base, intent: 'where-is' };
  }
  if (/^how (does|do|is|are|did|can)\b|\bhow .{1,60} works?\b|\bwalk me through\b|\bwhat happens (when|after|before)\b|\bwhat happens if (someone|somebody|people|a user|the user)\b|\bsteps? (to|when|for|of)\b|\b(flow|process|sequence|lifecycle) (of|for)\b|\bexplain (the )?(flow|process|sequence)\b/.test(l)) {
    const verb = /\b(delet|remov|chang|renam|replac)\w*/.exec(l)?.[0]; // stop words elsewhere, but here they name the action
    const action = verb && !terms.some((t) => /\s/.test(t)) ? [verb, ...terms] : terms;
    return { ...base, terms: action, phrase: action.join(' '), intent: 'how-does' };
  }
  if (/^why\b|\bwhy (do|does|did|is|are|was|were|use|choose|chose|pick|not)\b|\breasons? (for|behind|to)\b|\bpurpose of\b|\bwhat .{0,20}\bfor\?\s*$/.test(l)) {
    return { ...base, intent: 'why-use' };
  }
  if (scopeType === 'code' && (/\b(this|the selected|these) (function|code|lines?|file|snippet|method|class|block)\b|\bline by line\b|\bexplain (this|it|these)\b/.test(l) || deictic)) {
    return { ...base, intent: 'explain-code' };
  }
  // "Explain createTask like I know Python but not async": an explanation of code for a stated background
  if (persona && /^(explain|describe|walk me through|teach|help me understand|what does)\b/.test(l)) return { ...base, intent: 'explain-code' };
  if (/^(what('s| is| are)|what does .{1,60} mean|define|explain what|tell me about|describe|who is)\b|\bwhat is\b|\bwhat are\b/.test(l)) {
    return { ...base, intent: 'what-is' };
  }
  if (scopeType === 'code') return { ...base, intent: 'explain-code' };
  return { ...base, intent: 'general' };
}

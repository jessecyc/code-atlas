/**
 * One sentence for every idea of the library, for readers who have never written code. The library's own summary is a
 * definition for people who already know the words; this is what a list of ideas can show to everybody.
 * General knowledge, true for any project. ideaWords.test.ts checks that no idea of the library is missing.
 */
import type { ConceptSummary } from '@codeatlas/shared';

const PLAIN_WORDS: Record<string, string> = {
  // how programs are built
  'functions-and-call-stack': 'A function is a named set of steps that can be used again and again, like a recipe.',
  'modules-and-imports': 'A program is split into files, and each file says which other files it needs.',
  'data-structures': 'Different ways to arrange information in memory, such as lists, lookup tables and queues.',
  'type-systems': 'Every value has a type, such as text or number, and tools can warn when types are mixed up.',
  'classes-and-objects': 'A class is a template. The things made from it keep their own data and know what to do with it.',
  'error-handling': 'What the program does when something goes wrong, so it can recover or say clearly what happened.',
  'asynchronous-programming': 'The program starts something slow, such as a download, and does other work while it waits.',
  'event-loop': 'One worker that takes the next waiting job, finishes it, and moves on to the next.',
  'algorithmic-complexity': 'How much slower a program gets when it has more data to work through.',

  // how the code is organised
  'layered-architecture': 'The program is stacked in layers, and each layer only talks to the one below it.',
  'separation-of-concerns': 'Each part of the program has one job, so a change in one place does not disturb the others.',
  'repository-pattern': 'One place in the code does all the reading and saving, so the rest never touches the storage directly.',
  'dependency-injection': 'A part is handed the tools it needs instead of making them itself.',
  'event-driven-architecture': 'Parts announce that something has happened, and other parts react to it.',
  monorepos: 'Several related programs are kept together in one project folder.',

  // how pages and servers talk
  'client-server-model': 'One program asks, such as your browser, and another one answers, such as a server.',
  http: 'The way a browser or an app asks another computer for something and gets an answer back.',
  'rest-api': 'A tidy set of web addresses, where each address stands for one kind of thing, such as a task or an order.',
  json: 'A simple way to write data as text, so that different programs can read it.',
  'fetch-and-ajax': 'A page gets new information from the server without loading the whole page again.',
  cors: 'A rule in the browser that decides which websites may read answers from another website.',

  // what you see on the screen
  'dom-and-events': 'The page as the browser sees it, and how the code notices clicks, typing and scrolling.',
  'single-page-applications': 'The page loads once, and then only its contents change as you click around.',
  'react-components': 'The screen is built from small pieces that can be used again, such as a button or a card.',
  'react-hooks': 'How a piece of a React screen remembers things and reacts when they change.',

  // what happens behind the screen
  'nodejs-runtime': 'The program that runs JavaScript on a computer or a server, outside the browser.',
  'express-framework': 'A popular toolkit for building web servers with Node.js.',
  'python-web-frameworks': 'Ready-made kits for building websites and web services in Python.',
  middleware: 'Checks and small jobs that every request passes through before it gets its answer.',
  'input-validation': 'Checking what comes in from outside before using it, so that bad data does no harm.',
  'configuration-and-environment': 'Settings are kept outside the code, so the same program can run in different places.',
  'logging-and-observability': 'The program writes down what it does, so people can see later what happened.',
  caching: 'Keeping a copy of something close at hand, so it does not have to be fetched or worked out again.',
  'cli-applications': 'Programs you start by typing their name and a few options.',

  // keeping and moving data
  'relational-databases': 'Information is kept in tables that are linked to each other, like connected spreadsheets.',
  sql: 'The language used to ask a database questions and to change what is in it.',
  'database-transactions': 'Several changes count as one: either all of them happen, or none does.',
  'database-indexes': 'A lookup list that lets a database find things quickly, like the index at the back of a book.',
  orm: 'A translator between the things a program works with and the tables of a database.',
  sqlite: 'A complete database in one file, with no separate database program to run.',
  'key-value-stores': 'Storage that works like a coat check: show the ticket and get exactly that item back.',
  dataframes: 'Tables that are filtered, joined and reshaped with code, like a spreadsheet without the mouse.',
  'etl-pipelines': 'Data is collected, cleaned up, and then stored where it is needed.',
  'batch-vs-streaming': 'Working through data in one go, or piece by piece as it arrives.',
  'message-brokers': 'A post office for programs: messages wait there until someone picks them up.',
  'event-time-and-watermarks': 'Sorting events by when they happened, even when some of them arrive late.',
  'idempotency-and-deduplication': 'Doing the same thing twice has the same result as doing it once.',
  'data-lineage': 'A record of where data came from and what was done to it.',
  'workflow-orchestration': 'Something that runs many steps in the right order, on time, and tries again when one fails.',
  'checkpointing-and-recovery': 'Long work saves its progress, so it can continue after an interruption.',

  // numbers and statistics
  vectors: 'A list of numbers that describes one thing, such as a place, a word or a picture.',
  'dot-product': 'A quick sum that says how well two lists of numbers match.',
  'cosine-similarity': 'A score for how much two lists of numbers point the same way.',
  matrices: 'A grid of numbers, often with one row for each thing.',
  'graphs-and-graph-theory': 'Dots joined by lines, used to describe what is connected to what.',
  'probability-basics': 'Numbers that say how likely something is.',
  'descriptive-statistics': 'A few numbers that sum up a lot of data, such as the average.',
  'hypothesis-testing': 'A way to decide whether a difference is real or could be chance.',
  'p-values': 'How surprising a result would be if nothing were really going on.',
  'confidence-intervals': 'A range that shows how far off a measured number could be.',
  'ab-testing': 'Showing two versions to different people to see which one works better.',
  'variance-reduction-cuped': 'Using what was known before a test to see its effect more clearly.',
  'linear-regression': 'Drawing the straight line that fits the data best, to estimate one number from another.',
  'causal-inference': 'Finding out whether one thing really causes another, or only happens at the same time.',

  // working with AI
  'machine-learning-basics': 'The program learns patterns from examples instead of following rules that someone wrote.',
  'train-validation-test-split': 'Some examples are kept aside, so that a model is judged on data it has not seen.',
  'overfitting-and-regularization': 'A model that learns its examples by heart fails on new ones, and there are ways to avoid that.',
  'large-language-models': 'AI trained on a huge amount of text. It can write, summarise and answer, and it can be wrong.',
  'prompt-engineering': 'Writing the instructions for an AI so that it gives the answer you need.',
  'structured-outputs': 'The AI fills in a form instead of writing freely, so that the program can use the answer.',
  'tool-calling': 'The AI can ask the program to do something, such as look up a file, and the program does it.',
  'ai-agents': 'An AI that chooses its own next step, again and again, until the task is done.',
  'agent-orchestration-graphs': 'The steps of an AI task are laid out like a board game: which step comes next, and when.',
  embeddings: 'Texts or pictures are turned into numbers, so that similar ones end up close together.',
  'vector-search': 'Finding things by what they mean instead of by their exact words.',
  'approximate-nearest-neighbor': 'A faster way to find similar things that accepts missing one now and then.',
  'text-chunking': 'Long documents are cut into short passages, so that the right piece can be found.',
  'retrieval-augmented-generation': 'The AI first looks up the right passages and then answers from them, with the book open.',
  'lexical-search-bm25': 'Finding documents by the words in them, where rare words count more.',
  'hybrid-search': 'Searching by exact words and by meaning, and then joining both results.',
  'reciprocal-rank-fusion': 'A simple way to join several lists of results into one fair list.',
  reranking: 'A second, more careful look at the first results, to put the best ones on top.',
  'two-tower-retrieval': 'Two models, one for the question and one for the items, so that matches are found quickly.',
  'ranking-metrics': 'Ways to measure whether the best results really come first.',
  'llm-evaluation': 'Measuring how good the answers of an AI are, by asking it the same questions each time.',

  // keeping it safe
  authentication: 'Checking who someone is, for example with a password or a key.',
  authorization: 'Deciding what someone is allowed to see or do.',
  'secrets-management': 'Keeping passwords and keys out of the code and away from strangers.',
  'sql-injection': 'An attack that sneaks database commands into a text field, and how to prevent it.',
  'cross-site-scripting': 'An attack that makes a page run a stranger’s code, and how to prevent it.',
  'prompt-injection': 'Hidden instructions in a text that try to make an AI do something else.',

  // coping with trouble and heavy use
  'retries-and-backoff': 'Trying again after a failure, and waiting a little longer each time.',
  'rate-limiting': 'A limit on how often something may be asked for in a given time.',
  'queues-and-backpressure': 'Work waits in line, and the line tells others to slow down when it gets too long.',

  // checking that it works
  'unit-testing': 'Small automatic checks that one piece of the program does what it should.',
  'integration-testing': 'Automatic checks that several parts work together, not just one by one.',
  'test-doubles': 'Stand-ins used in tests, so that no real email is sent and no real service is called.',

  // getting it ready to run
  'package-management': 'A list of the ready-made building blocks the project needs, and a tool that installs them.',
  containers: 'The program is packed together with everything it needs, so it runs the same on any computer.',
  'container-orchestration': 'Something that starts several packed programs together and keeps them running.',
  'ci-cd': 'Every change to the code is checked automatically, and can be released automatically too.',
};

export function plainWords(idea: Pick<ConceptSummary, 'id' | 'summary'>): string {
  return PLAIN_WORDS[idea.id.replace(/^concept:/, '')] ?? idea.summary;
}

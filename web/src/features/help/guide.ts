/**
 * What the Help page says in lists: the pages, what can be read in which files, and the words of the app. Page names
 * come from lib/words.ts, so Help always calls a page what the bar calls it (guide.test.ts).
 */
import { PROJECT_TABS } from '../../lib/words';

export interface PageGuide {
  label: string;
  /** the question the page answers */
  question: string;
  what: string;
}

/** by the path of the page under /p/:id */
const PAGES: Record<string, Omit<PageGuide, 'label'>> = {
  '': {
    question: 'What is this?',
    what: 'What its author says it is, what you can do with it, how its parts fit together, and three first steps.',
  },
  explore: {
    question: 'What are its parts?',
    what: 'The big parts as boxes, with arrows for how they work together. Choose a box to see what it does, or look inside it. “Detailed diagram” shows every folder and file.',
  },
  flows: {
    question: 'What can it do, and what happens then?',
    what: 'Everything that starts something: what you can press, the addresses it answers, its commands and what it does by itself. Open one to follow it step by step.',
  },
  facts: {
    question: 'What does it need, use and keep?',
    what: 'How to start it, what to look at before you run it, its settings, its data, the outside services and libraries it uses, a check-up, and every file that was read.',
  },
  code: {
    question: 'Where is it written?',
    what: 'Every file as it was read, with what was found in it beside the lines.',
  },
  learn: {
    question: 'How do I get to know it?',
    what: 'A guided tour, the ideas of programming this project uses, explained in plain words, and what you have done so far.',
  },
};

export const PAGE_GUIDE: PageGuide[] = PROJECT_TABS.map((tab) => ({ label: tab.label, ...PAGES[tab.path] }));

export interface ReadingRow {
  files: string;
  found: string;
}

/** What is found in which files (server/src/analysis/parsers/index.ts, PARSER_CAPABILITIES). */
export const WHAT_IS_READ: ReadingRow[] = [
  {
    files: 'JavaScript, TypeScript and Python, also in Jupyter notebooks',
    found:
      'Everything on the pages: the parts and how they use each other, what you can press, the addresses, commands and timers, what the code reads, saves and contacts, the settings it reads, and every step that can be followed.',
  },
  { files: 'Web pages (HTML, Vue and Svelte)', found: 'The code inside them, the files they load, and their buttons and forms.' },
  {
    files: 'Lists of libraries and setup files, such as package.json, requirements.txt, Dockerfile and GitHub workflows',
    found: 'The libraries it needs, how it is started and built, and the names of the settings it expects. Values are never kept.',
  },
  { files: 'SQL files', found: 'The tables of a database and their columns.' },
  { files: 'Go, Java, Kotlin, C#, Rust, Swift, PHP, Ruby, C, C++ and a few others', found: 'The names of functions and classes. Not how they use each other.' },
  { files: 'Documents, pictures, data and every other file', found: 'Each one is listed with its kind and size. The README is quoted where it explains the project.' },
];

/** What no reading of the files can tell (the same three as Facts, What was read). */
export const CANNOT_TELL: string[] = [
  'Which way the program takes when it runs. CodeAtlas reads the files and never starts them.',
  'What happens inside an outside service after it was asked.',
  'Whether everything works with your real data.',
];

export interface WordGuide {
  word: string;
  meaning: string;
}

/** Words on the screens that someone who never coded may not know, in alphabetical order. */
export const WORDS: WordGuide[] = [
  { word: 'Address', meaning: 'A web address the app answers, such as /api/tasks. Its own pages or other programs ask it for something there.' },
  { word: 'Brief for your AI', meaning: 'A short text with the facts of a project. Paste it into any AI chat together with your question.' },
  { word: 'Command', meaning: 'A line you type in a terminal to start something, such as npm start.' },
  { word: 'Could not be followed', meaning: 'The code decides this only while it runs, so it cannot be read from the files.' },
  { word: 'Database', meaning: 'Where an app keeps its data in an orderly way, so it can find it again.' },
  { word: 'Function', meaning: 'A piece of code with a name that does one job. Other code uses it by its name.' },
  { word: 'Idea', meaning: 'Something general about programming that this project uses, such as a web server or a test. Learn explains each one.' },
  { word: 'Key', meaning: 'A secret code. Your Anthropic key lets CodeAtlas use Claude for you. GitHub calls its key a token.' },
  { word: 'Left closed', meaning: 'A file that was not opened, such as a picture or a downloaded library. Only its name and size are known.' },
  { word: 'Library', meaning: 'Code written by others that a project uses, so it does not have to write it itself.' },
  { word: 'Notebook', meaning: 'A file that mixes code, its results and text, often used to work with data. Its name ends in .ipynb.' },
  { word: 'Outside service', meaning: 'Something on the internet the code contacts, such as a payment service or an AI model.' },
  { word: 'Part', meaning: 'A piece of the project with one job, shown as a box on the map.' },
  { word: 'Quote', meaning: 'Words taken exactly as they are written in the project, in their own language, with the place they come from.' },
  { word: 'Setting', meaning: 'A value the app reads when it starts, often from a file called .env, such as a password for its database.' },
  { word: 'Version', meaning: 'The project as it was when it was read. Reading it again after a change makes a new version, and the older one is kept.' },
];

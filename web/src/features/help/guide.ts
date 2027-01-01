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
    question: 'How is my project built?',
    what: 'Every file that runs, drawn in its layer: the screens, the ways in, the logic, the AI and outside services, the data. Follow one feature through the drawing, or point at a file to see what it is connected to. The tables below say what each layer is for and which layer uses which.',
  },
  features: {
    question: 'What runs when I press this?',
    what: 'Everything a user can do and everything that runs by itself. Open one to see its files in the order they run, the functions in them, what is saved and contacted on the way, and which file to open first when you want to change it.',
  },
  files: {
    question: 'What does this file do, and what breaks if it changes?',
    what: 'One line for every file. Open one to see the files that use it, its functions, what it uses itself, and the features and data a change can reach.',
  },
  data: {
    question: 'Where is everything kept?',
    what: 'Each database table, saved file and browser storage, with the functions that write it, the functions that read it, and the features that need it. Tables that point to each other are drawn.',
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
      'Everything on the pages: the files and how they use each other, what you can press, the addresses, commands and timers, what the code reads, saves and contacts, and every step that can be followed.',
  },
  { files: 'Web pages (HTML, Vue and Svelte)', found: 'The code inside them, the files they load, their buttons and forms, and the server code that fills them in.' },
  {
    files: 'Lists of libraries and setup files, such as package.json, requirements.txt, Dockerfile and GitHub workflows',
    found: 'How it is started, and the names of the settings it expects. Values are never kept.',
  },
  { files: 'SQL files', found: 'The tables of a database and their columns.' },
  { files: 'Go, Java, Kotlin, C#, Rust, Swift, PHP, Ruby, C, C++ and a few others', found: 'The names of functions and classes. Not how they use each other, so the drawings stay empty.' },
  { files: 'Documents, pictures, data and every other file', found: 'Each one is listed at the end of Files.' },
];

/** What no reading of the files can tell (shown in Help). */
export const CANNOT_TELL: string[] = [
  'Which way the program takes when it runs. CodeAtlas reads the files and never starts them.',
  'What a name stands for when the program decides that only while it runs. The page of a feature then says “What could not be followed”.',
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
  { word: 'Behind the screens', meaning: 'Code that runs in the browser but is not a screen itself, such as the file that sends requests to the server.' },
  { word: 'Command', meaning: 'A line you type in a terminal to start something, such as npm start.' },
  { word: 'Could not be followed', meaning: 'The code decides this only while it runs, so it cannot be read from the files.' },
  { word: 'Database', meaning: 'Where an app keeps its data in an orderly way, so it can find it again.' },
  { word: 'Feature', meaning: 'One thing the app does from start to end, such as saving a note after a press on Save. It usually runs through several files.' },
  { word: 'Function', meaning: 'A piece of code with a name that does one job. Other code uses it by its name.' },
  { word: 'Key', meaning: 'A secret code. Your Anthropic key lets CodeAtlas use Claude for you. GitHub calls its key a token.' },
  { word: 'Layer', meaning: 'A group of files with the same kind of job, such as all files that show something, or all files that store something.' },
  { word: 'Left closed', meaning: 'A file that was not opened, such as a picture or a downloaded library. Only its name and size are known.' },
  { word: 'Library', meaning: 'Code written by others that a project uses, so it does not have to write it itself.' },
  { word: 'Notebook', meaning: 'A file that mixes code, its results and text, often used to work with data. Its name ends in .ipynb.' },
  { word: 'Outside service', meaning: 'Something on the internet the code contacts, such as a payment service or an AI model.' },
  { word: 'Request', meaning: 'What a screen sends to the server to get or save something. The server sends back an answer.' },
  { word: 'Setting', meaning: 'A value the app reads when it starts, often from a file called .env, such as a password for its database.' },
  { word: 'Table', meaning: 'One list in a database, such as all users or all orders, with the same columns for every entry.' },
  { word: 'Version', meaning: 'The project as it was when it was read. Reading it again after a change makes a new version, and the older one is kept.' },
];

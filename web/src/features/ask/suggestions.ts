/**
 * Questions worth asking about this project, made from what was found in it. Nothing here is guessed: every name in a
 * question is a button, command, folder, service or file of the project.
 */
import { firstControlText, type Door, type HomeResponse, type MapBox } from '@codeatlas/shared';
import type { About } from './askStore';

const MAX = 4;

export function suggestedQuestions(home: HomeResponse | undefined, about: About): string[] {
  switch (about.scope.type) {
    case 'project':
      return projectQuestions(home);
    case 'node': {
      const { nodeId } = about.scope;
      const box = home?.map?.boxes.find((b) => b.nodeIds.includes(nodeId));
      return box ? boxQuestions(box) : ['What is this for?', 'What would stop working without it?', 'What uses it?'];
    }
    case 'code':
      return about.scope.startLine
        ? ['What do these lines do?', 'When do they run?', 'What happens if something goes wrong here?']
        : ['What is this file for?', 'What would stop working without it?', 'Where should I start reading in it?'];
    case 'flow':
      return ['What happens here, in order?', 'What can go wrong on the way?', 'Where is the result saved or shown?'];
    case 'edge':
      return ['Why are these two connected?', 'What is passed from one to the other?'];
    case 'concept':
      return ['Where does this project use it?', 'What would be different without it?'];
  }
}

/** One question of each kind first, so the list shows how different questions can be. */
function projectQuestions(home: HomeResponse | undefined): string[] {
  if (!home) return [];
  const boxes = home.map?.boxes ?? [];
  const twin = boxes.find((b) => b.versions.length > 1);
  const outside = boxes.filter((b) => b.column === 'outside');
  const doors = home.topDoors.flatMap(doorQuestion);
  const offers = home.about?.offers?.from === 'readme' || home.about?.offers?.from === 'menu' ? home.about.offers.items : [];
  const kinds = [
    doors,
    outside.map((b) => `What is sent to ${b.title}, and when?`),
    offers.map((o) => `How does “${o.title}” work?`),
    twin ? [`What is the difference between ${twin.versions.map((v) => v.folder || v.title).join(' and ')}?`] : [],
    boxes.filter((b) => b.column === 'store').map((b) => `What exactly is kept in ${startOfTitle(b.title)}?`),
    ['Which file should I read first to understand it?'],
  ];
  const mixed: string[] = [];
  for (let i = 0; mixed.length < MAX && kinds.some((k) => k.length > i); i++) mixed.push(...kinds.flatMap((k) => k[i] ?? []));
  return [...new Set(mixed)].slice(0, MAX);
}

function doorQuestion(door: Door): string[] {
  switch (door.kind) {
    case 'action':
      return door.labelFrom === 'screen-text' ? [`What happens when I press “${firstControlText(door)}”?`] : [];
    case 'command':
      return [`What does “${door.literal}” do, step by step?`];
    case 'address':
      return [`What happens when ${door.literal} is asked for?`];
    case 'notebook':
      return [`What does ${door.literal} find out?`];
    default:
      return [];
  }
}

function boxQuestions(box: MapBox): string[] {
  if (box.column === 'outside') return [`What is sent to ${box.title}, and when?`, `What happens when ${box.title} does not answer?`];
  if (box.column === 'store') return ['What exactly is kept here?', 'What writes to it, and what reads it?', 'What happens when it is missing?'];
  return ['What is this part for?', 'What would stop working without it?', 'How does it work, step by step?'];
}

/** "Files on this computer" in the middle of a sentence; names such as "SQLite database" keep their capitals */
function startOfTitle(title: string): string {
  return /^[A-Z][a-z]+ /.test(title) ? `${title[0].toLowerCase()}${title.slice(1)}` : title;
}

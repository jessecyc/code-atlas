/** Names the licence of a licence file when its text is one of the well-known ones; never guesses. */
const KNOWN: [string, RegExp][] = [
  ['MIT License', /permission is hereby granted, free of charge, to any person obtaining a copy.{0,400}without restriction.{0,900}the above copyright notice and this permission notice shall be included/is],
  ['Apache License 2.0', /apache license\s+version 2\.0/i],
  ['GNU AGPL v3', /gnu affero general public license\s+version 3/i],
  ['GNU LGPL v3', /gnu lesser general public license\s+version 3/i],
  ['GNU LGPL v2.1', /gnu lesser general public license\s+version 2\.1/i],
  ['GNU GPL v3', /gnu general public license\s+version 3/i],
  ['GNU GPL v2', /gnu general public license\s+version 2/i],
  ['Mozilla Public License 2.0', /mozilla public license,? version 2\.0/i],
  ['BSD 3-Clause License', /redistribution and use in source and binary forms.{0,1200}neither the name of/is],
  ['BSD 2-Clause License', /redistribution and use in source and binary forms/i],
  ['ISC License', /permission to use, copy, modify, and\/or distribute this software for any purpose with or without fee is hereby granted, provided/i],
  ['The Unlicense', /this is free and unencumbered software released into the public domain/i],
  ['CC0 1.0', /cc0 1\.0 universal/i],
  ['Creative Commons Attribution 4.0', /creative commons attribution 4\.0/i],
];

export function readLicense(text: string): string | null {
  const head = text.slice(0, 4000).replace(/\s+/g, ' ');
  return KNOWN.find(([, re]) => re.test(head))?.[0] ?? null;
}

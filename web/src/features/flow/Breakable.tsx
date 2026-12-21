/**
 * Text copied from the code. A long line breaks after "/", "\", "." and "_" or before "(", never inside a word. A path
 * (`path`) breaks only after its folders, so a file name and its line number stay together.
 */
import { Fragment } from 'react';

const BREAKS = /(?<=[/\\._])(?=.)|(?<=\w)(?=\()/;
const PATH_BREAKS = /(?<=[/\\])(?=.)/;

export function breakPoints(text: string, path = false): string[] {
  return text.split(path ? PATH_BREAKS : BREAKS);
}

export function Breakable({ text, path = false }: { text: string; path?: boolean }) {
  return (
    <>
      {breakPoints(text, path).map((piece, i) => (
        <Fragment key={i}>
          {i ? <wbr /> : null}
          {piece}
        </Fragment>
      ))}
    </>
  );
}

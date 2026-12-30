/**
 * Buttons that stand in a list can move: a question goes away, and the next one takes its place under the finger. So
 * for a moment after anything moved, and after each answer, no Yes or No works.
 */
import { useLayoutEffect } from 'react';
import { cell } from './api.ts';

const STILL_MS = 600;
export const steady = cell(true);
let timer = 0;

export function moved() {
  steady.set(false);
  clearTimeout(timer);
  timer = window.setTimeout(() => steady.set(true), STILL_MS);
}

/** Tells that things moved, each time that `what` changes, before the person sees it. */
export function useMoves(what: string) {
  useLayoutEffect(() => {
    if (what || !steady.get()) moved();
    return moved;
  }, [what]);
}

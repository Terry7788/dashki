'use client';

// Back closes the open sheet. Each open sheet or modal adds one history entry
// (same address), so the phone's back gesture, or the browser's back button,
// closes it instead of leaving the page. Closing it any other way takes that
// entry away again.

import { useEffect, useRef } from 'react';

const KEY = 'dkModal';

// Starts from the clock so ids left in the history by an earlier load of the page are always lower.
let seq = Date.now();
// Open sheets by id, oldest first. Ids only grow, so a sheet opened on top of
// another always has the higher id.
const open = new Map<number, () => void>();
// history.back() calls of our own that have not landed yet, and the sheets
// that asked for an entry meanwhile (adding one now would be undone by it).
let backsInFlight = 0;
let waiting: number[] = [];

function topId(): number {
  const s = window.history.state as Record<string, unknown> | null;
  return typeof s?.[KEY] === 'number' ? (s[KEY] as number) : 0;
}

function addEntry(id: number) {
  window.history.pushState({ ...(window.history.state ?? {}), [KEY]: id }, '');
}

function ownBack() {
  backsInFlight++;
  window.history.back();
}

// A step that only closed a sheet, or passed over a dead entry, is ours alone:
// the address has not changed, and the Next.js router would reload the page on
// an entry it did not make. So this must hear the event before the router does.
function onPop(e: PopStateEvent) {
  const at = topId();
  if (backsInFlight > 0) {
    e.stopImmediatePropagation();
    backsInFlight--;
    // A page change slipped in between our back() and its landing, so the
    // back undid that instead: redo it.
    if (at && !open.has(at)) window.history.forward();
    if (backsInFlight === 0) {
      const ids = waiting;
      waiting = [];
      ids.forEach((id) => open.has(id) && addEntry(id));
    }
    return;
  }
  // The entry of a sheet that is gone (it closed by going to another page): keep going.
  if (at && !open.has(at)) {
    e.stopImmediatePropagation();
    window.history.back();
    return;
  }
  // Close whatever is open above where we landed, newest first.
  const above = Array.from(open.keys()).filter((id) => id > at);
  if (above.length) e.stopImmediatePropagation();
  above
    .sort((a, b) => b - a)
    .forEach((id) => {
      const close = open.get(id);
      open.delete(id);
      close?.();
    });
}

// Added as this file loads, which is before the router adds its own listener
// (it does that once the page is on screen): listeners run in the order added.
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', onPop, true);
  // The page was loaded onto the entry of a sheet from an earlier load (a reload with a
  // sheet open, or Back from a page that a link inside a sheet went to): step past it.
  if (topId()) ownBack();
}

/** While `isOpen`, going back calls `onClose` instead of leaving the page. */
export function useBackClose(isOpen: boolean, onClose: () => void): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const id = ++seq;
    open.set(id, () => closeRef.current());
    if (backsInFlight > 0) waiting.push(id);
    else addEntry(id);
    return () => {
      // Closed by going back: the entry is already gone.
      if (!open.delete(id)) return;
      // Closed some other way: take our entry away, unless the page has moved on.
      if (topId() === id) ownBack();
    };
  }, [isOpen]);
}

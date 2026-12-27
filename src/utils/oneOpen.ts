import { createEffect, on } from "solid-js";

/** Panes that share a place: opening one closes the others. */
export function oneOpen(...panes: [open: () => boolean, close: () => void][]) {
  panes.forEach(([open], i) =>
    createEffect(on(open, (opened) => {
      if (opened) panes.forEach(([, close], j) => i !== j && close());
    }, { defer: true })),
  );
}

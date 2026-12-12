import { reducedMotion } from "./accessibility";
import { stagger } from "./timing";

// Batched reveal for thumbnails: tiles show a skeleton while their picture
// loads, and the pictures appear together, in order, once the whole batch is
// ready, instead of popping in one by one as each download finishes.
//
// A batch is the set of tiles added close together. It is revealed when all of
// them are ready, or after WAIT ms with whatever is ready by then; any
// stragglers appear on their own as soon as they load.

const WAIT = 1200;
/** A tile that never reports ready (broken media) is shown anyway after this. */
const GIVE_UP = 5000;

type Entry = { show: () => void; ready: boolean; released: boolean };

export function createRevealer() {
  let batch: Entry[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    let i = 0;
    for (const e of batch) {
      e.released = true;
      if (e.ready) {
        const show = e.show;
        if (reducedMotion()) show();
        else setTimeout(show, stagger.tile(i++));
      }
    }
    batch = [];
  }

  /**
   * Register a tile. `show` runs when it may appear; call the returned
   * function once its media is loaded and decoded.
   */
  function register(show: () => void): () => void {
    const e: Entry = { show, ready: false, released: false };
    batch.push(e);
    timer ??= setTimeout(flush, WAIT);
    const ready = () => {
      if (e.ready) return;
      clearTimeout(giveUp);
      e.ready = true;
      if (e.released) e.show(); // straggler: its batch already went
      else if (batch.every((x) => x.ready)) flush();
    };
    const giveUp = setTimeout(ready, GIVE_UP);
    return ready;
  }

  return { register };
}

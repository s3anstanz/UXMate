const MINUTE = 60000;
/** How much has to be seen getting done before its speed says anything. */
const SURE = { share: .2, ms: 10000 };

/**
 * Times the audit for the live page: how long it has been at this stage, how much of it is done, and how long is left.
 * It only knows what it saw itself. A time left is given only for work that can be counted and goes at an even speed
 * (`count.timed`), and never once some of it is done again, because nobody can tell how much more that will be.
 * `look` is called every few seconds. `waiting` says that the agent cannot go on until the person does something, which is not work.
 */
export function pace() {
  let stage, began, last, seen = null, start = null, again = false, guess = null;
  return function look({ stage: now, count }, since, waiting = false, time = Date.now()) {
    // A computer that slept, or an audit that waited for the person, was not working.
    const gap = last === undefined ? 0 : time - last; last = time;
    if (waiting || gap > MINUTE) { if (began) began += gap; if (start) start.at += gap; if (guess) guess.at += gap; }
    const key = `${since}:${now}`;
    // Reading the code starts with the audit. A page that opens partway through any other stage cannot tell when that began.
    if (key !== stage) { began = now === 0 ? since || null : stage === undefined ? null : time; stage = key; seen = start = guess = null; again = false; }
    if (!count) { seen = start = guess = null; again = false; }
    else {
      if (seen && seen.of !== count.of) start = guess = null;
      else if (seen && count.done < seen.done) { again = true; guess = null; }
      if (count.timed) start ??= { at: time, done: count.done };
      if (start && !again && count.done > (seen?.done ?? count.done)) {
        const done = count.done - start.done, ms = time - start.at;
        if (done >= count.of * SURE.share && ms >= SURE.ms) guess = { at: time, ms: ms / done * (count.of - count.done) };
      }
      seen = count;
    }
    const part = count && count.done < count.of ? count.done / count.of : null, left = guess && part !== null ? guess.at + guess.ms - time : null;
    // Work that takes a minute longer than expected was guessed wrong.
    return { part, spent: began ? Math.max(0, time - began) : null, left: left === null || left < -MINUTE ? null : Math.max(0, left) };
  };
}

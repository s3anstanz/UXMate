/** Whether a workflow was recorded, on any size of screen. */
export const isRecorded = w => w.steps.some(s => s.screenshot || s.missed || s.phone || s.captureOmitted);

/**
 * Whether a problem was seen on this screen in this run. It counts only when the agent says so and the walk got here.
 * A step that failed when it was tried still shows something. One that was never tried shows nothing. The board uses this too.
 */
export const isVerified = (friction, step) => friction.verified === true && Boolean(step.screenshot || step.captureOmitted || step.missed && !/^(Not|No) /.test(step.missed));

// What agents write when they did not see the problem themselves. Prose can be read wrongly, so this only asks them to look again.
const SECOND_HAND = /\b(only|just) (read|found|seen) in\b|\b(read|seen|found) in (the )?(source|code)\b|\bfrom (the )?(source|code|source code)\b|\b(earlier|previous|prior|last) (run|audit)\b|\bnot (been )?(repeated|reproduced|performed|re-?checked|re-?tested|tried)\b|\bdid not (repeat|perform|try|reproduce)\b|^\S+\.\w+:\d+\.?$/i;

/** Problems marked as verified whose own evidence says otherwise, in words an agent can act on. */
export const evidenceProblems = workflows => workflows.flatMap(w => w.steps.flatMap(s => s.friction
  .filter(f => f.verified && (!f.evidence?.trim() || SECOND_HAND.test(f.evidence)))
  .map(f => `${w.id}, ${s.id}: "${f.problem}" is marked verified, but ${f.evidence?.trim() ? `its evidence says "${f.evidence}"` : 'it has no evidence'}. See it happen in this run, or set "verified" to false.`)));

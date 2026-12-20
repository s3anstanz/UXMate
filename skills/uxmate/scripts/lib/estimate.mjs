/**
 * A rough guide to what testing will take, so a person can weigh it before approving.
 * Per check: one tester working through one workflow with one lens, from the trial runs.
 * Reproducing each bug adds a little more. The real figures depend on the app and the model.
 */
export const PER_CHECK = { minutes: [3, 8], tokens: [40000, 150000] };
export const AT_ONCE = 4;

const round = (n, step) => Math.max(step, Math.round(n / step) * step);
const span = ([lo, hi], unit) => lo === hi ? `${lo} ${unit}` : `${lo} to ${hi} ${unit}`;
const minutes = ([lo, hi]) => hi < 90 ? span([round(lo, 5), round(hi, 5)], 'minutes') : span([lo, hi].map(m => Math.max(1, Math.round(m / 30) / 2)), 'hours');
const tokens = ([lo, hi]) => hi < 1e6 ? span([round(lo / 1000, 10), round(hi / 1000, 10)], 'thousand tokens') : span([lo, hi].map(t => Math.max(0.1, Math.round(t / 1e5) / 10)), 'million tokens');

export function estimate(checks, { atOnce = AT_ONCE } = {}) {
  const total = PER_CHECK.minutes.map(m => m * checks), rounds = Math.ceil(checks / atOnce);
  return {
    checks,
    oneAtATime: total,
    inParallel: PER_CHECK.minutes.map(m => m * rounds),
    tokens: PER_CHECK.tokens.map(t => t * checks),
    atOnce,
  };
}

/** One sentence for the person, such as "30 checks: about 1.5 to 4 hours one at a time ...". */
export function describeEstimate(e) {
  if (!e.checks) return 'No checks, so testing takes no time.';
  return `${e.checks} check${e.checks === 1 ? '' : 's'}: about ${minutes(e.oneAtATime)} one at a time, or ${minutes(e.inParallel)} with ${e.atOnce} at once, and ${tokens(e.tokens)} in all, plus a reproduction for each bug found. This is a rough guide: the cost in money depends on your model's price.`;
}

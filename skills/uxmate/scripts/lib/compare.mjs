const action = s => JSON.stringify(s.action ?? null, ['type', 'role', 'name', 'url', 'value']);

/** Step-by-step differences between two versions of a workflow. */
export function compareFlows(before, after) {
  const old = before.steps.map((s, index) => ({ ...s, index }));
  const matches = new Map();
  for (const s of after.steps) {
    const taken = new Set([...matches.values()].map(m => m.id));
    const match = old.find(o => o.id === s.id) ?? old.find(o => o.label === s.label && !taken.has(o.id) && !after.steps.some(x => x.id === o.id));
    if (match) matches.set(s.id, match);
  }
  const now = {};
  let furthest = -1;
  for (const s of after.steps) {
    const was = matches.get(s.id);
    if (!was) { now[s.id] = 'added'; continue; }
    now[s.id] = was.label !== s.label || action(was) !== action(s) ? 'changed' : was.index < furthest ? 'moved' : 'same';
    furthest = Math.max(furthest, was.index);
  }
  const kept = new Set([...matches.values()].map(m => m.id));
  const gone = Object.fromEntries(old.filter(o => !kept.has(o.id)).map(o => [o.id, 'removed']));
  return { now, before: gone, matches: Object.fromEntries([...matches].map(([id, m]) => [id, m.id])), changed: Object.keys(gone).length > 0 || Object.values(now).some(v => v !== 'same') };
}

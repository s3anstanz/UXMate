/**
 * Workflow names that a user would not say. Agents write the names, so this catches the usual slips:
 * a note to themselves, an id, or a part of the app where the goal should be. These are hints, not errors.
 */
const NOTE = /^(exploring|testing|checking|probing)\b|^(explore|test|check|probe|look)\s*:/i;
const ID = /^[a-z0-9]+([-_][a-z0-9]+)+$/;
// "Users page" names a screen. "Publish a page" does not, and the small word before the last one tells them apart.
const PART = /(?<!\b(a|an|the|my|our|your|this|new|another))\s(flow|workflow|page|screen|menu|dialog|drawer|modal|tab)$/i;
const NOUN = /^(?!(bring|ping|ring|comment|mention|document|implement|experiment|position|question|caption|auction|augment|supplement|complement)\b)\w+(tion|ment|ing)\b/i;

/** What to fix, in words an agent can act on. */
export function nameProblems(workflows) {
  const seen = new Map();
  return workflows.flatMap(({ id, title: raw, goal, steps }) => {
    const title = raw.trim(), key = title.toLowerCase(), found = [];
    const wrong = NOTE.test(title) ? 'names what you were doing, not what a user gets done.'
      : title === id || ID.test(title) ? 'is an id, not a name.'
      : PART.test(title) ? 'names a part of the app, not what a user gets done.'
      : NOUN.test(title) ? 'should start with what the user does, such as "Add", "Check" or "Send".' : '';
    if (wrong) found.push(`"${title}" ${wrong}${steps.length ? ` The steps end with "${steps.at(-1).label}" and the goal is "${goal}".` : ''}`);
    if (title.split(/\s+/).length > 8) found.push(`"${title}" is long. Aim for two to six words.`);
    if (seen.has(key)) found.push(`"${title}" (${id}) is also the name of ${seen.get(key)}. Say what sets them apart.`);
    else seen.set(key, id);
    return found;
  });
}

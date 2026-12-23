# Judge

Read all three proposals only after they are finished.

1. **Combine.** Keep everything at first. Merge two workflows only when the goal is the same, even if the steps differ.
2. **Check.** Open the cited evidence. Remove claims that do not hold up. Set `verified` to false on friction nobody saw in the running app during this run.
3. **Score importance** from 0 to 10 using the signals in `references/researchers.md`. Score each workflow alone, against those signals, not against its neighbours.
4. **Set `confidence` by evidence.** `high` needs two different kinds of signal. `medium` has one strong signal. `low` has only weak ones. Agreement between researchers is not proof, so never turn it into a percentage.
5. **Record `foundBy`** honestly. Researchers that were not separate agents (`ranBy.separate` is false) share one point of view, so their agreement is one finding, not several. The board and `uxmate review` say so.
6. **Keep dissent.** When a researcher disagreed or evidence conflicts, add one plain sentence to `dissent`.
7. **Cut to `maxWorkflows`.** Tell the person what was left out.

Drop anything listed as rejected in `uxmate memory`, unless it truly changed. Reuse ids from earlier runs.

Write titles the way a user would say them: "Create a task", not "Task creation flow". Keep step labels under about seven words.

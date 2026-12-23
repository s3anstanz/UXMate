# Get the full report without approvals

Add `auto` to go all the way to the report without stopping for approval. Use it for an agent working alone, or when one agent hands the job to another.

| Where | What to send |
|---|---|
| Cursor, Claude Code | `/uxmate auto` |
| Codex | `$uxmate auto` |
| A bot in Slack or another chat | "Run uxmate auto on this app and send me the report file." |

Asking for `auto` gives permission to test. The agent maps the app, records the workflows, runs two checks on each of the five most important ones, and sends you one report file. It does not ask the setup questions. It uses what your request says and safe defaults for the rest, and the report lists what it assumed. If it needs you to sign in or install a browser, that happens once at the start.

The report always opens on the workflow board, with the findings beside it. Nothing is marked right or wrong for you: check the workflows there, then use **Copy for your agent** to send your review back to the agent. An agent working alone lists its bugs as unconfirmed, because a second agent has to reproduce them. This works for web apps only; iPhone apps still need your approval along the way.

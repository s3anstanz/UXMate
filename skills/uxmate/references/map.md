# Map the code

Goal: a list of everything a user could meet, so gaps in exploring are visible.

1. Find the framework from the project's manifest, then its routes: files (Next.js, Remix, SvelteKit, Nuxt), a router (React Router, Vue Router, Angular), or the server (Rails, Django, Laravel, Express).
2. For each route, follow the code to the components a user acts on: forms, dialogs, menus, tabs, uploads, and anything opened by a button.
3. List user roles and permission checks. List states a user can land in: empty, loading, error, first use, limit reached, and signed out.
4. Note feature flags. A flagged route still counts. Mark it blocked later if it is off.

Skip purely visual pieces such as icons and layout wrappers. Use one item per thing a user would name, not one per file.

If the project is large, split it by folder or feature, and merge the lists by id.

Give `source` as a file and line. If you are unsure that something is reachable, include it: exploring will settle it.

# Map the code

Goal: a list of everything a user could meet, so gaps in exploring are visible.

1. Find the framework from the project's manifest, then its routes: files (Next.js, Remix, SvelteKit, Nuxt), a router (React Router, Vue Router, Angular), or the server (Rails, Django, Laravel, Express).
2. For each route, follow the code to the components a user acts on: forms, dialogs, menus, tabs, uploads, and anything opened by a button.
3. List user roles and permission checks. List states a user can land in: empty, loading, error, first use, limit reached, and signed out.
4. In a web app, say in `designSystem` whether the code already gives its colors, text styles and components names in one place: `full` if most screens use them, `some` if only a few do, `none` if there are none. The names a framework ships with, such as Tailwind's own colors, do not count. The board only offers to make one when it says `none`, so leave it out if you cannot tell.
5. Note feature flags. A flagged route still counts. Mark it blocked later if it is off.

Skip purely visual pieces such as icons and layout wrappers. Use one item per thing a user would name, not one per file.

If the project is large, split it by folder or feature, and merge the lists by id.

Give `source` as a file and line. If you are unsure that something is reachable, include it: exploring will settle it.

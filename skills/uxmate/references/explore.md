# Explore the app

`uxmate crawl` only follows links. It skips risky ones, never submits a form except `login` steps in `config.json`, and stops at the limits in `config.json`. It reports script errors and failed requests too. Keep those for testing.

1. Run `uxmate crawl`. For routes nothing links to, run `uxmate crawl --seed /path --seed /other`. A page with no link to it is worth telling the person about.
2. Run `uxmate coverage` and work through the gaps.
   - Use your own browser tool if you have one. Otherwise, or when the page needs the person's sign-in, write short walks in `looks.json`, in the same format as `workflows.json`, and run `uxmate look <id>`. They use the person's sign-in and never appear on the live page or the board, so keep `workflows.json` for real workflows. Your own browser does not have that sign-in.
   - Open dialogs, menus, tabs, and empty and error states.
   - Run `uxmate mark <item> reached` for each one you actually saw.
3. For anything you could not reach, run `uxmate mark <item> blocked --reason "Needs an admin account"`. Be specific. "Not tested" is not a reason.

Marks last for one audit. Crawling again keeps them, but a new audit starts without any.

Create only the test data you need. Never delete, buy, send, or invite anyone unless the person allowed it.

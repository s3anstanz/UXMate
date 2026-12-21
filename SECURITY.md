# Security

Found a security problem? Please don't open a public issue. [Report it privately](https://github.com/s3anstanz/UXMate/security/advisories/new) instead.

Include what happened, the steps to see it again, and your UXMate commit, coding agent and system. Leave out real passwords, keys and private screenshots.

Fixes go into `main`. Older copies are not updated, so install the latest one.

## What matters most

UXMate opens apps in a real browser and runs a small web page on your own computer. Reports about these are especially useful:

- opening a site that is not on the allowed list, including through a redirect
- performing a risky action, such as a delete, while `allowDestructive` is off
- another site or program reading the workflow board or approving it
- a password or key being saved to a file, or a saved sign-in ending up anywhere but `~/.uxmate/sessions/`
- text in an audited app running as code on the board, or steering the coding agent

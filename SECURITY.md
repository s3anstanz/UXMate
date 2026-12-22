# Security

Found a security problem? Please don't open a public issue. [Report it privately](https://github.com/s3anstanz/UXMate/security/advisories/new) instead.

Include what happened, the steps to see it again, and your UXMate version (`uxmate version`), coding agent and system. Leave out real passwords, keys and private screenshots.

Security fixes ship in the next release, as soon as they are ready. Only the latest release is supported, so update with `npx skills update`.

## What matters most

UXMate opens apps in a real browser and runs a small web page on your own computer. Reports about these are especially useful:

- opening a site that is not on the allowed list, including through a redirect
- performing a risky action, such as a delete, while `allowDestructive` is off
- another site or program reading the workflow board or approving it
- a password or key being saved to a file, or a person's sign-in to the audited app being written anywhere
- text in an audited app running as code on the board, or steering the coding agent

# Contributing to UXMate

```bash
npm install
```

```bash
npm run lint
npm test
```

Lint checks the board's scripts as the page joins them, so a name one piece uses but no piece defines is caught.

The tests drive a real browser. They include a check that nothing on the board covers, crosses or cuts off anything else, at many window sizes and with deliberately awkward content. Any change to the board has to keep that at zero.

Changes go in through a pull request against the `dev` branch, and reach users when a release moves them to `main` (see [how releases work](releasing.md)). The same tests run there on Linux and macOS, along with a check that a fresh install can open and explore an app. Branch names, commit messages and pull request descriptions follow the format in [AGENTS.md](../AGENTS.md), which also says how to review a change before you open it.

- [How it is designed](design.md)
- [The skill itself](../skills/uxmate/SKILL.md)

## Try the sample app

A small task app with bugs and UX problems planted in it, so you can see what UXMate finds. After `npm install`:

```bash
npm run sample
```

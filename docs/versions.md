# Update and choose a version

UXMate is released in numbered versions. The install command, `npx skills add s3anstanz/UXMate`, always gets the latest release. What changed in each release is in the [changelog](../CHANGELOG.md) and on the [releases page](https://github.com/s3anstanz/UXMate/releases).

To update, ask your assistant to run `uxmate update`. It moves you to the newest release and puts back the browser and iPhone tools you installed for UXMate. Version 0.1.0 does not have this command yet, so update that one with `npx skills update uxmate`.

To stay on one version until you choose to move, add it to the install command:

```bash
npx skills add s3anstanz/UXMate#v0.1.0
```

To try changes that are not released yet, install from the `dev` branch. It is tested, but it can change at any time:

```bash
npx skills add s3anstanz/UXMate#dev
```

Ask your assistant to run `uxmate version` to see which version you have.

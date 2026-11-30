# Desktop packaging

The desktop build uses Electron as a shell around the standalone Next.js
server. It starts a private PostgreSQL instance on localhost and points the
existing `DATABASE_URL`-based storage layer at it.

## Development

Build the standalone server, then start Electron:

```bash
npm run build
npm run desktop:dev
```

For `desktop:dev`, fetch the local PostgreSQL runtime first:

```bash
npm run desktop:postgres
```

To prepare every supported target:

```bash
npm run desktop:postgres -- --all
```

See `desktop/postgres/README.md` for the supported targets and archive layout.

## Installers

```bash
npm run desktop:package
```

This creates platform installers in `dist/`. Run the command on each target
operating system/architecture or use a CI build matrix. The PostgreSQL
binaries for that target must be present before packaging. From the repository
root, use `make desktop-package-linux`, `make desktop-package-windows`, or
`make desktop-package-macos`.

Docker is not required by the desktop app. It remains useful for server
deployments and development, but requiring Docker Desktop would make the
desktop installer substantially harder for users to install and run.

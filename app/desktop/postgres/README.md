# Bundled PostgreSQL binaries

The desktop package expects PostgreSQL runtime binaries in this layout:

```text
desktop/postgres/
├── win32-x64/bin/{initdb.exe,pg_ctl.exe,postgres.exe}
├── win32-arm64/bin/{initdb.exe,pg_ctl.exe,postgres.exe}
├── darwin-x64/bin/{initdb,pg_ctl,postgres}
├── darwin-arm64/bin/{initdb,pg_ctl,postgres}
├── linux-x64/bin/{initdb,pg_ctl,postgres}
└── linux-arm64/bin/{initdb,pg_ctl,postgres}
```

Fetch the supported runtimes with:

```bash
npm run desktop:postgres -- --all
```

The script downloads PostgreSQL 19.0.0 runtime archives, verifies their
SHA-256 checksums, and extracts them into this directory. The downloaded
binaries are intentionally ignored by Git; Electron Builder includes them in
the generated installer. They are distributed under the PostgreSQL license and
retain their upstream license files.

The desktop app stores the database and logs under the operating system's
Feasibility3D application-data directory. The database is initialized with
local trust authentication and is only bound to `127.0.0.1`.

# Local development environment and MCP servers

Moved here from `CLAUDE.md` on 2026-12-07 without rewording; `CLAUDE.md` keeps the index.

**Dated note, 2026-12-07.** The WSL userspace MongoDB described below no longer exists: `~/opt/mongodb` and `~/opt/mongosh` were gone by 2026-11-27, and nothing listens on `127.0.0.1:27017` or `27018`. The integration suite runs against a throwaway container instead:

```bash
docker run -d --rm --name deftrack-itest-mongo -p 127.0.0.1:27018:27017 mongo:8.0
MONGODB_TEST_URI=mongodb://127.0.0.1:27018 npm run test:integration
docker stop deftrack-itest-mongo
```

The `mongodb` MCP server had no instance to connect to and was removed from the local configuration on the same day; add it back when a local dev instance exists again.

## Local development environment

MongoDB runs as a **userspace install inside WSL Ubuntu 24.04** (same OS as the
target VPS), not via Docker and not via apt — `sudo` needs a password here and
system state is better left untouched.

```
~/opt/mongodb        MongoDB 8.0.29 (tarball)
~/opt/mongosh        mongosh 2.10.0
~/devnet-mongo/      dbpath, logs, start.sh, .creds (chmod 600, never leaves the machine)
```

```bash
wsl -d Ubuntu -- ~/devnet-mongo/start.sh          # start (auth enabled, 127.0.0.1:27017)
wsl -d Ubuntu -- ~/devnet-mongo/start.sh stop     # stop
```

WSL2 forwards the port, so Windows reaches it at `127.0.0.1:27017`. Two users
exist on `deftrack_devnet`, both verified against their boundaries:

| User | Role | Used by |
|---|---|---|
| `devnet_app` | `readWrite` on `deftrack_devnet` | the server (`.env`) |
| `devnet_ro` | `read` on `deftrack_devnet` | the MongoDB MCP server |

The integration suite (`npm run test:integration`) needs a **throwaway,
no-auth** instance of its own: it creates and drops a database per run, and
both users above are scoped to `deftrack_devnet` (a URI naming that database
is refused outright). Start one beside the dev instance and point the suite at
it:

```bash
wsl -d Ubuntu -- bash -c 'mkdir -p ~/devnet-mongo-itest/data ~/devnet-mongo-itest/log && ~/opt/mongodb/bin/mongod --dbpath ~/devnet-mongo-itest/data --logpath ~/devnet-mongo-itest/log/mongod.log --bind_ip 127.0.0.1 --port 27018 --fork --quiet'
MONGODB_TEST_URI=mongodb://127.0.0.1:27018 npm run test:integration
wsl -d Ubuntu -- ~/opt/mongodb/bin/mongod --dbpath ~/devnet-mongo-itest/data --shutdown
```

CI provides the same thing as a service container on 27017.

MongoDB **8.0** rather than the 7.x the plan names: 7.x is no longer among the
supported releases. 8.0 is the long-term branch; 8.2/8.3 are rapid releases.

## MCP servers

Configured at **local** scope (`~/.claude.json`), so no connection string ever
reaches this public repository.

| Server | Purpose |
|---|---|
| `context7` | version-specific library docs (Mongoose, Express, zod, Lit) |
| `mongodb` | schema inspection — **read-only**, `deftrack_devnet` only, local instance |
| `playwright` | browser automation; used from Phase 3 to verify views render |

The MongoDB MCP takes its connection string from `MDB_MCP_CONNECTION_STRING`
plus `MDB_MCP_READ_ONLY=true`; the `--connectionString` flag is deprecated and
would print the password in `claude mcp list` output.

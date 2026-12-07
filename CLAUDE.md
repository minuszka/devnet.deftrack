# CLAUDE.md

Working notes for this repository. Everything in them was verified against source,
not assumed; the reference notes carry file:line references so a fact can be
re-checked when the node is upgraded.

This page is the part every session needs. The long notes live under
[`docs/agent/`](docs/agent/); the table below says which one to read before which
kind of work. Read the one the task needs before acting, not afterwards.

## Devnet operations pointer

Live devnet state and the experiment queue are kept outside this repository, in the
local ops state page `D:\www\defcon-work\ops\ACTIVE.md`; the rules for devnet work
are beside it in `OPS-RULES.md`. Read both before acting on a deployment or a test.
Owed verifications and their history are in `plan.md` (a local file, not in this
repository); update it when something closes. Dated observations in the reference
notes are history, not the current state.

## What this project is

An explorer for a DeFCoN **devnet**, whose primary job is to record every DKG
round — including the ones that **did not happen** — and attribute member
failures to operators. It observes; it never touches consensus.

## Commands

```bash
npm install            # workspaces: shared, server, client
npm run typecheck      # all three workspaces
npm run build          # shared -> server -> client
npm run dev            # server :4100 + client :5190 (Vite proxies /api)
npm test               # server unit tests (vitest)
```

## Reference projects (read-only — copy from, never edit)

| Path | What | Use for |
|---|---|---|
| `~/DEFCON` (WSL Ubuntu), branch `v22.1.x` | DeFCoN Core, the build target | RPC semantics, LLMQ params |
| `d:\www\DeFCoN_Explorer\` | production explorer (deftrack.xyz) | Mongoose models, pollers, v1 route conventions, ops scripts |
| `d:\www\SCAN\` | Lit 3 explorer front-end | design system and component architecture |

The node source of truth is the **WSL** checkout, not `d:\www\DEFCON\` — the
latter sits on an unrelated branch with a deleted working tree.

## Devnet identity

| | |
|---|---|
| Network name | `defcon-q60` (identical `-devnet=` on every node, or nodes will not see each other) |
| Domain | `devnet.deftrack.xyz` |
| Database | `deftrack_devnet` |
| systemd unit | `deftrack-devnet.service` |
| Node role | plain full node + devnet seed node — **not** a masternode |

## Reference notes

| Before you | Read |
|---|---|
| touch the fleet, a daemon, a wallet, staking, a build or a roll | [operational-notes.md](docs/agent/operational-notes.md), [where-things-run.md](docs/agent/where-things-run.md) |
| design a run or read its result | [measurement-caveats.md](docs/agent/measurement-caveats.md) |
| reason about consensus rules, LLMQ parameters, the DKG schedule or an RPC's output | [node-verified-facts.md](docs/agent/node-verified-facts.md) |
| work on the ZMQ observer or the `protx listdiff` walker | [event-observation.md](docs/agent/event-observation.md) |
| deploy the explorer, restore a backup, or declare an Experiments record | [deploying.md](docs/agent/deploying.md) |
| run MongoDB or the integration suite locally, or change an MCP server | [local-dev-and-mcp.md](docs/agent/local-dev-and-mcp.md) |

## Traps that have each cost a day

One line each; the full account, with source references, is in the notes above.

- **The masternode count is a consensus input.** The PoSe ceiling and the cost of
  a DKG exclusion scale with the number registered; recompute both before
  predicting a ban.
- **A masternode can never also stake, and instance 11 is not always a staker.**
  The test is the BLS key in the conf, not the instance number.
- **`/usr/local/bin/defcond` on half the fleet is a mainnet node.** The devnet
  binary is `/opt/defcon-devnet/bin/defcond`; compare binaries by hash, never by
  version string.
- **A roll across a Q60 base block fails that DKG cycle.** Time it from the phase
  schedule: start at base+10 and finish before +20.
- **`sendmany` returning a txid proves nothing.** Check the mempool, and never let
  the seed wallet pick its own inputs.
- **Exit code 0 is not proof that anything was built, deployed or verified.**
  Check the timestamp, the served bundle, and that a verifier can also pass.
- **A round forming and a round being healthy are different questions.** Show the
  formation rate and the health ratio together.
- **Do not measure in the first rounds after a restart or a revive,** and place an
  outage across the Sentinel announcement window, or it measures nothing.
- **A node's tip is not the network's tip.** Ask a second observer before calling
  a lock, a ChainLock or a transaction absent.

## Derived values to store

- `punishedCount = size - numValidMembers`
- `maxPossibleBan = size - minSize` — the structural ceiling on how many
  masternodes one round can punish. Displaying it is what makes a profile
  change legible.

## Behaviour the UI must make obvious

A failed DKG mines no commitment, and the node's punishment loop is guarded by a
non-null commitment check — so **nobody is PoSe-punished**. Failed rounds are
shown explicitly as `formed: false, punishedCount: 0`. Distinguishing "quorum
paused" from "quorum punished the network" is the whole purpose of this tool.

## Conventions

- **API envelope:** `{ success, data }`; paged endpoints always return the true
  `total` alongside the page. The production `/events` endpoint truncates at its
  limit with no indication — do not repeat that.
- **Validation:** zod on every route input; bounded `limit` / `hours`.
- **Caching:** `withCachePolicy` sets response headers and nothing else --
  `Cache-Control` and `X-Cache-Profile`, on four profiles (`no-store`, 10 s,
  60 s, 300 s), chosen against the shape of the data. There is **no server-side
  cache and no in-flight dedup**; this entry claimed both for months, which
  would have been read as "a repeated heavy query is already cheap" while every
  one of them hits Mongo.
- **Commits:** no `Co-Authored-By` trailer — commits show the repository owner
  as the sole author.
- **Retention:** all TTLs >= 90 days, or disabled. The production noise TTL was
  shorter than the ban window, which made a real mainnet fork impossible to
  correlate afterwards.

## Hard constraints

- Never commit `.env`, RPC credentials, API keys, BLS keys, or non-public host
  addresses. **This repository is public** — a leaked secret must be rotated,
  not just deleted in a later commit.
- Never connect to the production deftrack MongoDB, and never reuse production
  RPC credentials or ingest tokens.
- Do not modify the reference projects.
- No market/price integrations, no migration hot-wallet tracking, no DNS-seeder
  feed — meaningless on a test chain.

## Deploying and the Experiments record

Use `ops/deploy.sh` on the VPS. Building is not deploying: nginx serves the webroot,
not `client/dist`. Backups, the health endpoint's behaviour and the simulator's chain
pins are in [deploying.md](docs/agent/deploying.md), with the full text and the model
example for the two rules below.

- **Every binary rollout gets an Experiments record that says what changed:** each
  code change with its PR number and gate, `nodeVersion`, `nodeGitSha`, the binary
  hash in the notes, targets by host label, and a hypothesis and expectation written
  before the rollout.
- **Every run opens with a paragraph a non-engineer can read,** written at
  declaration, before the result is known. The closing notes start the same way.
- The record is public: bug class, rationale and test coverage only; never a host
  address, reproduction steps or exact trigger inputs.

## Gotchas

- `.env` with CRLF breaks `set -a; . ./.env` on Linux (`$'\r': command not
  found`). `.gitattributes` forces LF; keep it that way.
- The workspace folder name contains a space (`devnet .deftrack`) — quote paths.
- The planning-docs folder is named with 19 exclamation marks. In `.gitignore`
  the leading `!` must be escaped (`\!!!...`) or git reads it as a negation.

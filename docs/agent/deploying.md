# Deploying, backups and the Experiments record

Moved here from `CLAUDE.md` on 2026-12-07 without rewording; `CLAUDE.md` keeps the index.

## Deploying

Use `ops/deploy.sh` on the VPS. **Building is not deploying:** `npm run build`
writes the client to `client/dist`, but nginx serves `/var/www/devnet.deftrack`.
A deploy that stops after the build leaves the site on whatever bundle was last
copied there by hand -- which happened for two days, during which every client
change appeared to have silently failed to take effect. The script rsyncs and
re-checks which bundle the webroot actually serves.

The VPS `.env` carries the simulator's chain identity pins
(`SIMULATION_EXPECTED_CHAIN`, `SIMULATION_EXPECTED_GENESIS_HASH`) since
2026-09-05, read from the node's own `getblockchaininfo` and `getblockhash 0`.
Without them every simulator evidence call -- draft, preflight, the
forming-quorum view -- answers 500 with `simulator chain identity pins are not
configured`, and nothing had asked before, so the gap went unnoticed for weeks.
A fresh deployment must set them before the simulator is touched.

The explorer database is backed up nightly since 2026-09-14. `ops/mongo-backup.sh` is installed as
`/usr/local/sbin/deftrack-mongo-backup`, with the `deftrack-mongo-backup.{service,timer}` units.
It runs mongodump as the read-only user, checks the archive before pruning, and writes a `.sha256` and
a manifest beside each archive. The procedure, restore check and rollback are in
[`docs/MONGO_BACKUP_RUNBOOK.md`](../MONGO_BACKUP_RUNBOOK.md). The archives hold non-public host
addresses, so every copy that leaves the VPS must stay private.

**Measure an RPC client change against its mechanism, not only against the error count.** #181 closes pooled
RPC sockets after 15 s. It was deployed on 2026-09-14, and one visible browser tab polled through a half hour
on each side of the deploy:
- **Errors:** no `socket hang up` at all in the half hour before, so a drop in errors could not show anything.
- **Connections:** new explorer connections to the seed RPC went from about 1 to about 2 per minute. This was
  sampled every 5 s, so both rates are lower bounds.
- **Concurrency:** the number of connections open at once barely moved.

That doubling of new connections is the mechanism showing.

**The health endpoint answers 503 for up to one sync interval after any block gap longer than 5 minutes.**
`evaluateReadiness` measures idleness from `lastSyncedAt`, which only moves when a block is indexed; an idle tick
writes `heartbeatAt` instead. Measured twice on 2026-09-14 (10:21Z and 11:31:57Z). It is not a sync fault:
the endpoint recovers at the next tick.

### Every binary rollout gets an Experiments entry that says what changed

Whenever DeFCoN code is changed, built and shipped to the fleet, the run
declared in the explorer's **Experiments** view must describe that change in
full. It is the only place the code and the chain are tied together later: the
git log knows the commits, the hosts know the binary, the chain shows a
behaviour change at some height -- and nothing but the run record says they are
the same event.

Minimum for such a run:

- `intervention.description` -- every code change in the build, one line each,
  with its PR number and the activation height or gate that switches it on.
  "PoS kernel v2" is not a description; "#109: weighted target divides
  hash/weight instead of multiplying, which truncated at 256 bits and could
  rank a larger stake below a smaller one; devnet gate 4000" is.
- `nodeVersion` and `nodeGitSha`, plus the binary `md5sum` in `notes` -- the
  version string does not identify a build, and has already named three
  different binaries at once on this project.
- `intervention.targets` -- what was actually replaced, by **host label**
  (`fullnode-4`), never by IP: the explorer is a public site.
- `hypothesis` and `expected`, written *before* the rollout rather than fitted
  to the result afterwards.

Because that site is public, the disclosure rule that governs PR text governs
this field too: bug class, fix rationale and test coverage -- never
reproduction steps or exact trigger inputs.

### Every test starts with a summary a non-engineer can read

Every Experiments run -- a rollout, an outage simulation, a parameter
change, any test -- opens with a plain-language paragraph written **at
declaration**, before the result is known, and it goes first in the run's
`hypothesis` so the frozen record carries it. The technical hypothesis follows
it. The reader to write for is someone who follows the project but does not
read code: no function names, no RPC names, no heights without saying what
they mean. It says what is being done, what should happen, why it matters,
and what the test is meant to prove. The example that set the standard
(2026-09-03, the Sentinel Layer outage run):

> This is a live devnet test where 5 masternodes are intentionally stopped
> for 6 epochs to compare how the Sentinel Layer and the existing DKG-PoSe
> system react.
>
> The Sentinel Layer should detect all 5 offline masternodes from the first
> missed epoch and keep reporting exactly those 5 in every following epoch.
> Because it is still running in shadow mode, it does not ban them or suspend
> rewards -- it only records what would happen.
>
> DKG-PoSe works differently: it only penalizes an offline masternode if that
> node happens to be selected into a quorum, so its reaction is expected to be
> slower and less predictable.
>
> The 5 offline masternodes are only 3.3% of the network, well below the 15%
> mass-outage protection threshold, so the network should continue normally.
>
> After 6 epochs, the 5 masternodes are restarted. The Sentinel counters should
> then return to zero within one epoch.
>
> Goal of the test: prove that the Sentinel Layer can detect offline
> masternodes quickly and accurately without causing false alarms or
> disrupting the network.

The same rule applies to the closing notes: the first paragraph of the
result says in the same language whether the test proved what it set out to
prove, and what was found that was not expected.

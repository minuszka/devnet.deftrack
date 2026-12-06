# CLAUDE.md

Working notes for this repository. Everything here was verified against source,
not assumed — the "Verified facts" section carries file:line references so it
can be re-checked when the node is upgraded.

**Open work lives in `plan.md`** (a local file, not in this repository): the owed experiment runs and what
blocks each, what in the current binary is still unproven and why, the tooling
debts every measurement exposed, and the v23/M-02 items parked by decision.
This file records what is known; `plan.md` records what is not yet done. Read it
before planning the next run, and update it when something closes — an owed
verification that lives only in a conversation is an owed verification that gets
skipped, which has already happened once.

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

## Where things run

| | |
|---|---|
| Explorer + seed node | the devnet VPS; `deftrack-devnet.service`, `/opt/devnet-deftrack/app` |
| Second devnet node | same host, `defcond-devnet2`, exists so the seed has a peer -- **and it stakes**: `staking=1`, wallet `devnet2`, 10.05 M DFCN, about 4 % of blocks (22 of 500, measured 2026-09-08). Nothing observes it directly -- the explorer's own `SeedStatusService` reads the seed's RPC, and since 2026-09-08 the **peer's wallet too**, through the optional `PEER_RPC_*` block. Its payout scripts are folded into the **`seed` host row**, because `byHost` groups production by machine and two daemons on one box are one machine. Set on this devnet since 2026-09-08: `unattributedBlocks` went 21 -> 0 and `byHost.hhi` from `null` to **0.1179** over 500 blocks, nine machines, `seed` at 4.2 %. On any deployment where that block is missing, devnet2's key is unattributed and `byHost.hhi` is `null` **for the whole network**, since the index is withheld while any producer is unmapped. The header counts nine **stakers** either way: the eight fullnodes plus this one |
| 152 masternodes | 16 hosts, ports 19799-19808, `defcon-devnet-mn@N`. Eleven are in the rollout inventory and log in as root: the 8 DeFCoN fullnodes with 10 each, and three more with 9. The other five carry 14, 10, 7, 7 and 7, and log in as their own unprivileged users, not root |
| 8 fleet stakers | **instance 11**, and only on the 8 DeFCoN fullnodes -- a masternode cannot stake, so block production needs its own daemon. The remaining hosts carry masternodes only, which is why a wallet-side staking fix gains them nothing and is not worth a restart |
| Node binaries | The **seed** runs `/usr/local/bin/defcond` (BDB wallet). The **fleet does not**: its binary is `/opt/defcon-devnet/bin/defcond`, the `--without-bdb` build, and `devnet2` runs that same artefact under the name `defcond-nobdb`. On 8 of the 16 hosts `/usr/local/bin/defcond` exists but is a **mainnet** node (datadir `/var/lib/defcon` or `/data`) — those machines co-host production mainnet, so a fleet probe written against `/usr/local/bin` measures the wrong chain on half the fleet and says nothing about it. Measured 2026-09-11: all 16 hosts and all 155 running fleet daemons carry `d067c3dd6ba9a29eb86797db75816a47`, the seed `07ac4318…` |

Reach the fleet through the jump host; the per-node key lives there, not
locally. `ssh devnet` reaches the explorer VPS directly.

**The masternode count is a consensus input, not a statistic.**
`CalcMaxPoSePenalty` is `max(100, GetAllMNsCount())` and a DKG exclusion costs
`CalcPenalty(66)` = `(max(100,N) * 66) / 100` in C++ integer division
(`deterministicmns.cpp:328-340`, applied at `:1131`), so both the ban threshold
and the penalty scale with the size of the network. `GetAllMNsCount()` is
`mnMap.size()` -- it counts PoSe-banned nodes too, and only falls when a
collateral is spent, so **a ban wave does not lower the threshold for the
survivors**.

At 152 registered the threshold is 152 and one exclusion is exactly 100 (151
gives 99, 154 gives 101 -- the round number is a coincidence of this network
size, not a property of the code). One exclusion alone never bans at any size.
Decay is 1/block and `DecreaseScores` runs *before* the block's transaction
loop (`:810` vs `:815`), so two exclusions `g` blocks apart score `200 - g`:
banned iff `200 - g >= 152`, i.e. **g <= 48 blocks**, and g = 48 exactly bans
(the test is `>=`). Four profiles punish on interleaved schedules, two of them
every 24 blocks (`llmq_50_60` and, above 3120, `llmq_defcon` -- which also share
the same mining window, so those two really can be mined in one block).

Two corrections to what this entry said before, both verified at
`7fbb1ec15a`:

- **"a coincidence costs 300 and bans outright" was wrong twice.** `PoSePunish`
  clamps with `std::min(maxPenalty, ...)` (`:355`), so 300 is never a state the
  chain holds -- it saturates at 152. And coincident *cycle starts* are not
  coincident *penalty blocks*: penalties land in the mining window, and the
  windows differ (`llmq_50_60` [+10,+18] vs `llmq_400_60` [+20,+28]), so at a
  multiple of 72 those two are mined about ten blocks apart. The conclusion
  survives anyway, for a simpler reason: **the second penalty alone already
  bans.** A preset that wants a genuine coincidence must be built on mining-window
  intersection in absolute height, not on shared cycle starts.
- **"at 110 or fewer the penalty is 66" was wrong.** `CalcPenalty(66)` is 66 only
  up to **N <= 101** (at 102 it becomes 67). At N = 110 the penalty is 72; at 151
  it is 99. The two-exclusion window at N <= 100 is **g <= 32** (132 - g >= 100),
  not 48, and it narrows as the ceiling rises. Every ban estimate made with
  "66 at 110" understated the penalty by up to 50%.

  The right way to ask whether a profile can ban **on its own** is whether two of
  its consecutive rounds fit inside the decay: with penalty `P`, ceiling
  `M = max(100, N)` and interval `I`, that is `2P - M >= I`. For `llmq_400_60`
  (I = 72) it first holds at **N = 226** (at 225 the score is 71). So at 110 that
  profile is not "marginal" -- it has **38 blocks of headroom**, and the earlier
  note claiming otherwise was wrong in the opposite direction. What bans at 152 is
  two exclusions from the 24-block profiles, not one profile alone.

## Operational notes earned the hard way

- **`sendmany` returning a txid is not proof of anything.** One funding
  transaction never reached the mempool and only `sendrawtransaction` revealed
  why: `bad-txns-premature-spend-of-coinbase`. The seed node stakes
  continuously, so immature coinstake outputs are always present for coin
  selection to pick. After any send, check the mempool.

- **A masternode refuses to start below `maxconnections=125`.** The node
  enforces it; `LimitNOFILE=4096` in the unit keeps ten instances per host
  clear of the default cap.

- **The per-wallet staking switch does not survive a restart.** `staking=1`
  only enables the subsystem; `setstaking <id>` must run afterwards, which
  `ExecStartPost=/usr/local/bin/defcon-enable-staking` does. **`setstaking` is
  a toggle, not a setter**, and `getstakinginfo` answers a JSON boolean nested
  under the wallet id -- the original hook matched the string `"true"`, never
  matched, and toggled unconditionally. The versioned, tested replacement is
  `ops/defcon-enable-staking` (see `plan.md` for the owed installation).

- **A solo node never leaves `MASTERNODE_SYNC_BLOCKCHAIN`,** and
  `pos/minter.cpp:164` refuses to stake until `mn_sync.IsSynced()`. With one
  peer it completes on its own; without one the chain stops after a restart.

- **The fleet binary is a separate artefact and drifts.** After the
  mainnet-parity change the 80 masternodes still ran the pre-parity build:
  identical `-version` string, different consensus, so they synced headers to
  999 -- exactly `lastPowBlock` -- and downloaded no blocks at all. It looked
  like a network fault. Compare `md5sum`, not the version string, and ship the
  binary with any consensus change.

- **An unlocked transaction waits `WAIT_FOR_ISLOCK_TIMEOUT` to be mined; a
  locked one is mined at once.** `BlockAssembler::TestPackageTransactions`
  drops any package whose transaction is not InstantSend-locked unless
  `CChainLocksHandler::IsTxSafeForMining` agrees, and that is simply
  `txAge >= WAIT_FOR_ISLOCK_TIMEOUT` (`llmq/chainlocks.h`; 600 s inherited,
  120 s from the InstantSend-on-Q60 change). Before `llmq_60_75` first formed
  no lock could arrive and the full wait was always paid -- an earlier version
  of this note said "every transaction waits 10 minutes", and that was true
  then. Measured 2026-09-03 at height 7014: `sendrawtransaction` at 10:58:07,
  ISDLOCK at the seed 10:58:08, mined 10:58:10. **Mainnet still pays the full
  wait on every transaction**, because its InstantSend profile is one the
  enabling switch never admits there; the fix rides the v23 bundle. A
  transaction sitting in the mempool with an enormous fee is therefore normal,
  not stuck -- raising the fee changes nothing. And read the lock *before* the
  block is ChainLocked: `HandleFullyConfirmedBlock` then prunes the islock, so
  `instantlock_internal` reverts to false and `getislocks` answers `None`,
  while `instantlock` stays true through the ChainLock.

  **Measured under Q60, 2026-09-10** (two declared runs, 40 transactions):
  lock latency median ~2.7 s, p90 ~5 s, max 7 s; the double spend of a locked
  coin refused with `tx-txlock-conflict`. Two traps the runs exposed. First,
  `instantlock` is islock **OR** chainlock (`instantlock_internal` is the islock
  alone), so a mined transaction in a ChainLocked block reads locked on the
  ChainLock's word -- the probe once scored one "mined-with-lock" after 734
  polls that all read unlocked. Second, **a non-masternode's "no lock" is not
  evidence that no lock exists**, and the reason is exact (three runs, 60
  transactions, every verdict predicted; `ops/islock-selection-reproduce.py`
  with a fixture from the chain): the verifier re-derives the signing quorum
  from the islock's `cycleHash` with **rotation** logic -- select at `B+23`,
  retry at `B-1` (`instantsend.cpp:862-875, 912-935`) -- while the signer of
  this **non-rotated** type chose by min-hash over the four quorums active at
  `tip-8` (`quorums.cpp:1330-1384`). A lock signed by a quorum older than one
  cycle is therefore checked against {B and older} where the signer chose
  among {B and newer}, and is rejected as `invalid sig in islock` whenever an
  older quorum outscores B -- about 1/5, 1/3 and 3/7 at two, three and four
  cycles of age -- but only when the ISLOCK outruns its recovered signature,
  because `HasRecoveredSig` short-circuits the reconstruction and that path
  carries the quorum explicitly. An earlier version of this note said "near a
  DKG cycle boundary"; the rejected locks were sent mid-cycle with every node
  at the same tip, and that reading is withdrawn. The seed and devnet2 rejected
  such locks while the producer mined the transaction locked, or -- the eight
  fleet stakers are non-masternodes and reject the same way -- after the 120 s
  unlocked wait the assembler only waives for `IsLocked` (`miner.cpp:409-415`).
  Benign for safety, misleading for measurement, and a fork-integration defect
  for the Core audit (Dash's InstantSend rotates; ours does not; the fix is to
  take the quorum at `cycleHash` directly for a non-rotated type). Ask a second
  observer, and read the `instantsend` log category, before calling a lock
  absent.

- **A masternode can never also stake.** `init.cpp:997` soft-sets
  `disablewallet=1` whenever `masternodeblsprivkey` is present, and overriding
  it with an explicit `disablewallet=0` makes the node refuse to start at all:
  "You can not start a masternode with wallet enabled". Distributing block
  production therefore needs a separate daemon per host -- instance 11 of the
  same systemd template, with a wallet and no BLS key.

  **But "instance 11" does not mean "staker", and acting on that shorthand
  takes a masternode off the network.** The host carrying 14 masternodes has an
  `mn11` that *is* a masternode: its conf holds a `masternodeblsprivkey`, and
  `defcon-devnet-mn@11` there is one of its fourteen. Measured 2026-09-11 while
  stopping block production for a roll -- a first pass keyed on "the unit is
  active" counted **9** stakers on the fleet and would have masked that
  masternode for the whole roll, which is the surest way to manufacture the
  PoSe ban wave the roll exists to avoid. The decisive local test is the BLS
  key, not the instance number, not the inventory: conf carries
  `masternodeblsprivkey` -> masternode, leave it alone; no such line -> staker.
  With that test the fleet answers **8 stakers, 1 masternode-at-11, 7 hosts
  with no mn11 at all**, and the `masternode-at-11` line is the negative
  control that proves the filter discriminates.

  Second trap in the same probe, and it is the one that nearly carried the day:
  on the hosts that do not log in as root the datadirs are mode 0700 owned by
  `defcon`, so a bare `[ -f /opt/defcon-devnet/mn11/defcon.conf ]` answers
  **false for a file that is there**. The first classifier read that as "no
  conf" and therefore "not a staker" by luck rather than by reason. Every
  filesystem test in a fleet probe goes through `sudo -n` on those hosts, or it
  reports absence it cannot see ([[verify-the-verifier]]).

- **`createwallet` defaults to a legacy wallet the fleet build cannot create.**
  The `--without-bdb` binary answers "Compiled without bdb support (required for
  legacy wallets)"; pass `descriptors=true` (and `load_on_startup=true`).

- **Never let the wallet pick its own inputs on the seed node.** It stakes
  continuously, so its balance is full of coinstake outputs below
  `COINBASE_MATURITY` (25, and spending needs depth 26), and automatic selection
  keeps choosing them: `sendmany` returns a txid and the transaction never
  reaches the mempool. Select inputs explicitly from `listunspent <minconf>`,
  and exclude anything equal to the collateral amount.

- **`abandontransaction` on a broad filter destroys wallet accounting, not
  coins.** Abandoning 16 transactions at once dropped the reported balance from
  1.09 billion to 380 million; `rescanblockchain 0` rebuilt it exactly. The
  chain is the record -- the wallet is a cache of it.

- **A stakeable output has to be inside `stakeValueRange`.**
  `chainparams.cpp:572` sets `{ 10000, 12500000 }` DFCN on this devnet since the
  parity change, and `SelectCoinsForStaking` filters `AvailableCoins` by it. An
  output of 50,000,000 is therefore invisible to staking however long it
  matures, and `getstakinginfo` reports `weight: 0` with a full balance and no
  error. The seed only stakes because its coins are 11,000,000 PoW rewards --
  inside the range by accident. Fund a staker in outputs of about 10,000,000,
  and never in one lump.

- **A binary that compiles is not a binary that runs.** A fleet build made in
  WSL linked against the build host's `libminiupnpc` and `libnatpmp`, which the
  targets do not have. It was installed on the seed host before anyone noticed;
  the node it replaced would not start, and `defcond -version` on the target was
  the first thing that said so. Nothing in the build log did -- the compile
  succeeded and the exit code was 0. `ldd <binary> | grep "not found"` on a
  **target** host, before installing anywhere, costs one second and would have
  caught it. `ops/fleet-deploy.sh` now runs that check on a real fleet host and
  refuses to continue without it. Configure the fleet build with
  `--without-bdb --without-miniupnpc --without-natpmp`.

- **`make` exiting 0 is not proof that anything was built.** Three times in one
  day a build reported success while compiling nothing: once `make` had no rule
  for the object name given, once a backgrounded build was killed by a stray
  `&`, once the file simply was not rebuilt. Each time the exit code said 0.
  What actually settles it is the **object or binary timestamp against the build
  start**, and the count of `CXX`/`CXXLD` lines in the log. The no-rule case
  has one everyday form: `make src/test/test_defcon` from the top of the tree
  answers "Nothing to be done" with exit 0, because the top Makefile has no
  rule for a path that already exists. It bit again on 2026-09-07 and a
  measurement nearly ran on a stale binary; the form that builds is
  `make -C src test/test_defcon`.

- **The devnet's evodb was never corrupt -- the verifier was.** An earlier
  version of this note recorded that the diffs do not reproduce the snapshots
  and that repair could not mend it. Both halves were wrong, and the real
  defect was in the tool: `VerifySnapshotPair` and `RepairSnapshotPair` called
  `ApplyDiff` -- which is `const` and *returns* the advanced list -- without
  assigning the result, so verification compared every interval against its
  unmoved base snapshot. That fails exactly like corruption fails:
  `ApplyDiff: can't find an updated masternode, id=0` on every pair. Fixed in
  #73 with a regression test; with the fix, `evodb verify` on this datadir
  answers 3 pairs verified, 0 errors -- including the 1304 diffs an earlier
  broken repair had rewritten, so even that rewrite was correct in content.
  The `internalId` theory recorded here before was a story invented to explain
  a fault that did not exist.

  Three lessons survive. `-Wunused-result` had flagged both call sites in
  every build log all day, and nobody read the warnings -- the compiler knew.
  "Successfully repaired 1304 diffs, verified 0 snapshots in 0s" is a
  self-contradicting success line, and the marker it wrote then suppressed
  startup verification on every later boot, so no later restart could catch
  it. And a verification tool must be proven able to *pass* on known-good
  data before its failures are believed: ours had never once passed anywhere,
  and that alone should have indicted the tool, not the database.

- **devnet2 runs a differently-named binary, and every roll has missed it.**
  `defcond-devnet2.service` executes `/usr/local/bin/defcond-nobdb`, not
  `/usr/local/bin/defcond` -- it is on the same host as the seed but needs the
  `--without-bdb` artefact, the same one the fleet gets. So installing the seed
  binary updates the seed and leaves devnet2 on whatever it had. Found on
  2026-09-05 by asking each daemon what it held rather than reading its conf:
  161 of 162 answered, and the one that could not was devnet2, still on a build
  from three PRs earlier. A conf-only check would have called that roll
  complete. `grep -l defcond-nobdb /etc/systemd/system/*.service` says who uses
  it -- today, only that one unit.

- **Check the firewall on every host, not one.** Two of the eight fullnodes run
  `ufw` with `-P INPUT DROP`; the other six have no filtering. Generalising
  from the first host cost 20 unreachable masternodes and a PoSe ban wave that
  looked like real data.

- **A descriptor wallet could not stake before v22.1.5, and RPC could not see
  that it had stopped.** `CStakeWallet::CreateCoinStake` called
  `EnsureLegacyScriptPubKeyMan(*wallet)` (`src/pos/stake.cpp`), an **RPC
  helper** that throws `JSONRPCError(RPC_WALLET_ERROR, "This type of wallet does
  not support this command")` whenever the wallet has no legacy ScriptPubKeyMan
  (`src/wallet/rpcwallet.cpp:132`) -- which is every descriptor wallet. A
  `JSONRPCError` is a `UniValue`, not a `std::exception`, so `ThreadStakeMiner`
  reported `Exception: <null>` and the thread exited on the first block it tried
  to stake, each of the eight fleet hosts within 48 seconds of its coins
  maturing.

  **Fixed upstream in #59, and confirmed running.** On v22.1.5 every fleet
  staker's debug.log shows five `threadstakeminer thread start` lines against
  four `thread exit` lines: the four exits are the older binaries, and the fifth
  thread is still alive. Six distinct P2PK kernel keys won blocks 2626-2637, so
  block production is genuinely distributed and no longer the seed alone.

  What survives the fix is the diagnostic lesson: `getstakinginfo` reports
  `staking: true` with a full weight whether or not the minter thread is
  running, because it reads wallet state and not the thread. **A dead minter is
  invisible from RPC.** Count `threadstakeminer thread start` against `thread
  exit` in the log; that is the only place the difference shows.

- **A descriptor wallet books its own coinstake as a `send`, but the balance is
  correct on v22.1.5.** The coinstake pays `vout[1]` to a **pay-to-pubkey**
  script built from the kernel key, and consensus requires that:
  `CheckBlockSignature` (`node/miner.cpp:630`) reads `vtx[1]->vout[1]`, and only
  its `PUBKEY` branch works -- the `PUBKEYHASH` branch builds a `CPubKey` from a
  20-byte hash and always fails `IsValid()`. On the earlier binary a wallet
  tracking only `pkh(...)` scripts did not recognise that output as its own:
  fullnode-4 was observed going 50M to 30M with `send -5,000,250.00` twice per
  win.

  That drain does not reproduce on v22.1.5. Across a window in which five of the
  eight stakers won a block, each of those five gained **exactly +500** -- the
  PoS reward -- and none lost principal; all eight sit just above 50,000,000
  with `immature` at zero. Old `send` rows from before the fix are still in
  `listtransactions` and are history, not a current symptom: read the balance,
  not the row type.

- **Debian 13 has no `libdb5.3++`,** so a wallet build linked against Berkeley
  DB will not run there. The fleet uses a `--without-bdb` build with SQLite
  descriptor wallets, which does stake. The seed node keeps its BDB wallet and
  must not be given the other binary.

- **A node stuck below the tip may be on a marked-conflicting fork, not merely
  behind.** After the v22.1.5 restart two masternodes on one host sat at 2427
  while the network ran at 2624, one of them holding 12 peers -- which rules out
  a connectivity problem. `getchaintips` told the real story: their active tip
  was a 2427 the network had abandoned, and the network's actual 2427 was listed
  `status: conflicting`. Neither node held a ChainLock at all (`getbestchainlock`
  answered "Unable to find any ChainLock"), so the marking did not come from
  one.

  `BLOCK_CONFLICT_CHAINLOCK` is a separate bit from `BLOCK_FAILED_MASK`, and
  `ResetBlockFailureFlags` clears it only when `ignore_chainlocks` is true
  (`validation.cpp:3740-3762`). So plain `reconsiderblock <hash>` does nothing
  here; **`reconsiderblock <hash> true`** is what releases it. Both nodes went
  from 2427 to the tip within 60 seconds, no reindex needed. Pass the network's
  hash for the forked height -- descendants are cleared with it.

- **Stalled block production and a slow block are hard to tell apart, and the
  ISLock timeout makes the difference.** A gap of 454 seconds looked like the
  chain had stopped; it was one block waiting out `WAIT_FOR_ISLOCK_TIMEOUT` for
  a batch of 23 transactions, and it mined all of them at once. Blocks either
  side of it were 56-130 seconds apart. Before concluding the chain has stalled,
  check whether the mempool is non-empty and the node is logging `CreateNewBlock`
  -- and read the node's log timestamps as **UTC**, which is an hour or two off
  the wall clock the surrounding commands print.

- **The PoSe ban waves were a parameter, not a fault: `dkgBadVotesThreshold 3`.**
  `dkgsession.cpp:672` marks a member bad once `badMemberVotes >= threshold`,
  and the inherited devnet profiles set that to **3 votes out of 50/60 (6%)**
  where mainnet Dash uses 80%. Three peers that missed your contribution --
  routine on a mesh where a handful of quorum connections are always in
  flux -- were enough to punish; punishment accrued faster than the 1/block
  decay between hourly rounds; 100 meant ban. The fingerprint that identified
  it: `llmq_400_60` (badVotes 30) at health 1.00 in the same blocks where
  `llmq_50_60`/`llmq_60_75` (badVotes 3) punished 12-16 members. It also
  explains months of `formationRate 1.00` next to low health: `minSize 3`
  forms anything, `badVotes 3` punishes everyone. Fixed mainnet-proportionally
  (40/48); the Q60 profile ships with 48. Do not "fix" a wave by reviving
  into it -- the treadmill refills.

- **A reconfigure can silently kill dependency tracking.** After the
  maintainer-mode configure regeneration, header edits stopped triggering
  dependent rebuilds: `touch` on `consensus/params.h` + `make` recompiled 15
  of 1081 objects. Every incremental build after a header-layout change was
  then a potential **mixed-ABI binary** -- ours crashed with memory access
  violations at 0x12c in every test fixture and failed base58 spork-address
  parsing, symptoms that look nothing like their cause. Detection is one
  line: `find . -name '*.o' ! -newer <touched-header> | wc -l` after a make
  that claimed success. Remedy: `make clean` after any configure
  regeneration, and treat "surprisingly few CXX lines after a header change"
  as an alarm, not a gift.

- **A devnet consensus parameter can live in the conf, and a copied datadir
  without it strands.** `CDevNetParams::UpdateDevnetDSLActivationHeightFromArgs`
  reads `-dslactivationheight` (default: unreachable), and every devnet node
  carries `dslactivationheight=5472` (with `minsporkkeys=1`) under `[devnet]`
  in its conf. The first `TRANSACTION_POSE_SERVICE_COMMITMENT` (type 10) sits
  in block 5496; a node started without the argument rejects that block as
  `bad-txns-type` on reindex or initial sync, marks it invalid, and strands at
  5495 with an `invalid` tip at 5496. Seen on a local copy of devnet2's block
  files, diagnosed as a consensus bug for an hour, and disproved by the
  argument: the same binary reindexes straight through it.
  `ContextualCheckTransaction` takes its height from `pindexPrev`; the code
  was right and the parameter was missing. Copy the whole `[devnet]` section
  (minus secrets) when cloning a datadir or writing a conf, and diff confs
  before declaring that a binary cannot sync past a height. The same mechanism
  exists for the ComputeNode height. At v23 the height must be pinned in
  `chainparams.cpp` for mainnet.

- **Tests that fail on any build of this tree, because they inherit Dash's
  constants.** Reading one of them as a regression costs an hour each time.
  Two names have left this list: `subsidy_tests` and
  `block_reward_reallocation_tests` **both pass** as of 2026-09-05, measured on
  the deployed commit (`plan.md` §6), and were still listed here as
  inherited-failing -- a stale entry here costs the same hour as a missing one,
  in the other direction. What remains:
  `validation_chainstate_tests/chainstate_update_tip` (it activates a regtest
  assumeutxo snapshot at height 110 and compares the UTXO hash against Dash's
  constant, which this fork's regtest chain -- different genesis, subsidy and
  premine -- never reproduces; on 2026-09-07 the critical check
  `CreateAndActivateUTXOSnapshot` fails outright); **five** `wallet_tests`
  cases (`scan_for_wallet_transactions`, `importwallet_rescan`,
  `coin_mark_dirty_immature_credit`, `ListCoins`,
  `select_coins_grouped_by_addresses` -- 500-coin coinbase assumptions;
  `WatchOnlyPubKeys` stood on this list until 2026-09-07 and **passes** on
  `c739d9f504`); and the functional `rpc_getblockstats.py`, whose fixture
  expects a subsidy of 500 where this chain pays 11,000,000 per proof-of-work
  block (`{'subsidy': 1100000000000000} != {'subsidy': 50000000000}`).
  **Re-measured 2026-09-07 on the deployed `c739d9f504`** (`~/DEFCON-tests`,
  -O2, one process per suite so an abort cannot hide the rest): 156 suites,
  764 cases entered, exactly 16 suites failing, and that set equals the CI
  gate's exclusion list in `build.yml` name for name -- nothing newly broken,
  nothing silently fixed at suite level. Prove a suite is inherited-failing by
  running it on the base commit in the same tree before blaming a change, and
  treat a name on this list as an observation with a date on it rather than a
  standing fact.

- **Two staking hardenings worth knowing about (#167).** Staking selection took
  `AvailableCoins` at its word and never read `fSpendable`, so a watch-only
  output that passed value, depth, type and age could be chosen as a kernel the
  wallet cannot sign -- an attempt that fails after the search, and a lost
  block if that kernel wins. And `getstakinginfo.expectedtime` was a 64-bit
  product: on 2026-09-02 the devnet's network weight put it within two per
  cent of 2^64, past which it wraps to a small, believable number (47 s for a
  true 2911 s). Now 256-bit. Watch `netstakeweight` on any network a few times
  larger than this one.

- **The block index rewinds a reorg on its own up to 200 blocks and refuses
  anything deeper until an operator confirms the fork point.** The refusal is
  recorded in the sync error ("an operator has to confirm a rewind that deep"),
  the health endpoint reports `sync` failing, and the index stays exactly as it
  was -- a disagreement that deep is a symptom (a node reindexed onto another
  chain, a datadir restored from a backup), not a reorg. Until 2026-09-07
  nothing existed to confirm with and the only way out was dropping the
  database, which is what the lab explorer needed on 2026-09-06. Now, from the
  VPS:

  ```bash
  curl -s -H "X-Admin-Api-Key: $KEY" http://localhost:4100/api/v1/admin/sync/rewind
  #  -> verdict "operator", forkPoint {height, hash, depth}: the HIGHEST height at which index and node agree
  curl -s -X POST -H "X-Admin-Api-Key: $KEY" -H 'Content-Type: application/json' -d '{"height": <forkPoint.height>, "hash": "<forkPoint.hash>"}' http://localhost:4100/api/v1/admin/sync/rewind
  ```

  Confirm exactly what GET reports. The service re-derives the fork point
  before acting and answers 409 to any other height or hash, to a request
  while a tick is running, and to a disagreement that is absent or within the
  automatic depth. The insistence on the highest agreeing height is not
  pedantry: a deeper rewind resets quorum rounds that `quorum listextended` can
  no longer describe, and that failed-round record is then gone for good. A
  `no-common-history` verdict means the node disagrees at genesis -- a
  different chain, which no rewind can join. The confirmed rewind is written
  on the sync cursor (`operatorRewind`: who, when, to where, how many blocks
  dropped) and the next tick follows the surviving chain.

- **A rolling restart fails the Q60 DKG cycle whose base block falls inside
  it, and loses the Sentinel epoch that contains it.** Measured 2026-09-10: a
  16-host, 17-minute roll straddled the `llmq_defcon` base at 10920; 38 of the
  60 selected members were on hosts restarted at or after the session's
  Initialized stage, and `dkgsessionhandler.cpp:756-786` lets a daemon join a
  DKG only at that stage -- a later start waits for the next cycle. Fewer than
  `minSize` 44 remained, so no commitment was possible; `llmq_50_60` at the
  same base formed 47/50 because its `minSize` is 3 and mid-session restarters
  had already sent contributions. The three penalised were all on the host
  restarted **13 s before the base block**: a roll punishes the node that is
  down around the base, not the one restarting mid-session. To the sentinels a
  fleet-wide restart is an outage, and that epoch went absent. Time a roll from
  the phase schedule in `llmq/params.h`, never from when messages happened to be
  seen: `llmq_defcon` sets `dkgPhaseBlocks = 2` over five phases, so the session
  runs base+0..+10 and **Commit occupies +8..+10** --
  `.dkgMiningWindowStart = 10` carries the comment `dkgPhaseBlocks * 5 = after
  finalization`. A roll therefore starts at **base+10**, not +8; this line said
  "+8..10 blocks" until 2026-09-12, which reads as "after Commit" and is one
  phase early. It must also end before the Sentinel report pool freezes at +20,
  which leaves +10..+19 -- a span that unavoidably overlaps the commitment
  **mining** window (+10..+18, `dkgMiningWindowEnd`). So if the covered cycle
  mines no commitment, that is the reason, and it is declared before the roll
  rather than explained after it; likewise the absent epoch. The explorer
  now names the covering run on such a round ("Explained"), and every failed
  round since the first masternode existed has one -- 20 of 20.

- **A leading dash on `ExecStartPost=` discounts the exit status, not the
  waiting.** `ops/defcon-enable-staking` used to wait 60 x 5 s = 300 s for a
  staking wallet, every unit carrying it has `TimeoutStartSec` 90 s, and a
  hook still running at 90 s fails the start and `Restart=on-failure` loops
  the daemon. On the seed (`staking=0`) that was a certainty, not a race: the
  node's RPC answers `{}` from `liststakingwallets` both when staking is off
  and while the wallet vector is not built yet (`src/pos/minter.cpp:189`
  returns before `MultiwalletInitialize`), so the hook can only spend its whole
  budget there. Measured before installing, 2026-09-10; the budget is now 12
  tries, the seed carries no hook, and the node-side gap is with the audit.
  Any hook wired into a unit must fit inside that unit's start timeout.

- **`ops/deploy.sh` reported a finished, working deploy as failed** because its
  readiness check asked the API once at 0 ms after `systemctl restart` and got
  "Couldn't connect"; under `set -e` that also hid the served-bundle check. It
  polls for 60 s now. A tool whose last word is wrong in the alarming direction
  trains the operator to ignore it, which is the more dangerous failure.

## Measurement caveats that are easy to get wrong

- **The devnet punishes on four profiles; the v23 mainnet will punish on
  two.** `IsQuorumTypeEnabledInternal` (`llmq/options.cpp:188-191`) admits
  `llmq_50_60`, `llmq_60_75` and `llmq_25_67` on TESTNET or DEVNET only: they
  are registered on mainnet, never form there, and v23 leaves that as it is
  (dropping them from the list is deferred). Here they form every 24 and 48
  blocks and every exclusion they hand out is a real PoSe penalty, so a devnet
  figure quoted for mainnet is **pessimistic by whatever those two
  contributed** -- on 2026-09-10 by all of it: the #222 roll's three penalties
  all sat in one `llmq_50_60` round, and as mainnet would count it that roll
  punished nobody. The failed Q60 round from the same roll, by contrast, is
  mainnet-relevant one for one. Since 2026-09-10 the explorer tags those
  types `devnet-only` wherever a profile is named, and every experiment
  outcome carries `mainnetRelevant` -- the same window with the profiles
  mainnet never forms held out (`domain/mainnetRelevant.ts`, registry flag
  `formsOnV23Mainnet` in `config/llmq.ts`). Quote a roll's penalties both
  ways, and say which. Do not "fix" it by switching the two profiles off on
  the devnet: that costs a consensus change and a roll, removes the densest
  DKG sample on this mesh, and buys no mainnet fidelity while mainnet's own
  threshold-3 `llmq_400_60` is itself a deferred item.

- **ChainLock coverage starts at the first lock ever seen,** not at the start
  of the chain. Before masternodes existed a lock is impossible, not missing;
  counting that era reported 88% where the truth was 99%.

- **ChainLock latency is an observation.** The node says whether a block is
  locked, never when the CLSIG arrived, so resolution equals the poll interval
  and blocks locked before the watcher started carry `null`, not a number.

- **A node's tip is not the network's tip, and on this devnet the gap reaches
  minutes.** Measured 2026-09-10 with `ops/block-arrival-lag.py` over one
  window (heights 10540–11125, the rollout excluded) on five daemons: the
  time between a block's own header timestamp and the node connecting it is
  median 2 s and p90 6–9 s everywhere, but **0.7 % to 3.6 % of blocks land more
  than 120 s late**, p99 82–297 s, max 448 s. The seed — the explorer's own RPC
  source — is the worst of the five; devnet2 on the same machine is three times
  better, so it follows the peer set rather than the host. In eleven of the
  seed's twenty late blocks the node names the culprit itself
  (`Timeout downloading block … from peer=N, disconnecting`, one full
  block-download timeout), twice with two peers in a row for one block.

  Consequence for every measurement taken at the seed: a lock, a ChainLock or a
  transaction that "did not arrive" may be a block that had not arrived, and
  nothing in RPC says so while it lasts. Two of the sixty InstantSend
  transactions on 2026-09-10 were exactly that. Run the tool over the window
  before attributing a delay to a quorum, and prefer a second observer for any
  wall-clock claim.

- **A median block interval is 0.693 of the mean, and the target governs the
  mean.** Intervals are exponentially distributed (a Poisson process), so the
  median sits at `mean x ln 2`: measured over 40 blocks on 2026-09-05, mean
  161.6 s and median 112 s, an exact fit. Read the median against the 150 s
  target and a chain within 8 % of it looks 25 % too fast. The experiment
  outcome has carried both since 2026-09-07; compare the mean.

- **`lastPaidHeight` answers only for each node's most recent payment.** Which
  masternode a block paid comes from `masternode payments <blockhash>`, stored
  at index time; every masternode here shares one payout address.

- **Do not measure in the first rounds after a revive or a restart.** Reviving
  46 masternodes at height 2404 returned the network to 80 enabled, and the
  selection immediately drew 50 of them into the next `llmq_50_60` round --
  before their DKG mesh had re-formed. That round closed at health 0.16 with 42
  members punished, the next at 0.32 with 34, and penalties accumulated to the
  ban threshold for 21 nodes. `quorum dkgstatus` showed it plainly at the time:
  `members=50 connected=25`, with `recvContrib` still at the pre-revive count.
  Nothing was wrong with the network; the measurement was taken while it was
  still re-connecting. Wait for the mesh, or record the round as an artefact of
  the intervention.

- **A round forming and a round being healthy are different questions.** In the
  window above `formationRate` was **1.00** -- every round that decided did
  form -- while the median health ratio was 0.24. Reading only the formation
  rate would have reported a healthy network at the exact moment it was
  punishing 55 of its own members. The two numbers must always be shown
  together.

- **Operator attribution is by host IP** with an explicit proTxHash override.
  It is declared through the admin API, never inferred, and never committed:
  the host addresses are not public and this repository is.

- **A rule the chain is too young to reach is not measured by the chain.** The
  PoS kernel v2 change (#109) has two halves and this devnet can observe only
  one of them. The weighted target -- `hash/weight` division instead of a
  multiply that truncated at 256 bits -- acts on every stake attempt from the
  activation height. The lifted `stakeAgeRange` upper bound cannot bind until
  an unspent output is older than that bound: 60 days on devnet
  (`chainparams.cpp:573`), against a chain that began on 2026-08-21. Nothing
  can exercise that half before roughly 2026-10-20.

  Age here is block-time arithmetic -- `inputAge = nTime - nBlockFromTime`
  (`pos/kernel.cpp:225`) -- not wall clock, which is why a unit test or a
  regtest node with `setmocktime` reaches it in seconds while the devnet cannot
  reach it at all. Both directions are already covered off-chain:
  `src/test/pos_kernel_tests.cpp` builds the same fixture against
  `nPosKernelV2ActivationHeight` 0 and `max()`.

  So an experiment closed in this window measured the target change and not the
  age cap, and must say which. Claiming the lift was validated on-chain would
  be the same error as reading `formationRate` without the health ratio: a true
  number answering a question nobody asked.

  **Measured 2026-11-24: the window opened and nothing used it.** A read-only
  scan of every block from 33609 (2026-10-20) to 54043 found 20,435
  proof-of-stake blocks, one per height, with 0 RPC errors. The oldest kernel
  was **27.02 days** old (block 49778, kernel coin from 34322, hand-checked
  against raw RPC). The median was 1.4 days and p99 10 days; none was over 60
  days. The nine staking wallets (8 fleet stakers, devnet2) held no stakeable
  output older than 14.8 days that day.

  A staking coin wins and is replaced long before 60 days, so continuous
  staking never builds an over-cap kernel on this devnet, however old the chain
  gets. Only a coin kept out of staking that long can: the seed's non-staking
  wallet holds 22,312 of them. The range above is complete. Blocks 0 and 1
  carry Dash's 2014 genesis time, but block 1's only output is an unspendable
  `OP_RETURN`, so the first spendable coin is block 2 (2026-08-23). The first
  block that could carry an over-cap kernel is therefore after 2026-10-22, not
  2026-10-20. Upper bound and lift at `5f6c4152`: `chainparams.cpp:758-759`.
  Age arithmetic: `pos/kernel.cpp:246-252`.

  **Observed 2026-12-06 by staking a deliberately aged coin**
  (`stake-age-cap-lifted-aged-kernel-2026-12-06`, closed at 60744). Block 60727's
  kernel was 102.9 days old: 344,234.37 DFCN from block 1886, against the 5,184,000 s
  bound. The block was ChainLocked, and the census at 60730 put all 139 fleet daemons
  and 9 of 9 seed-machine nodes on a chain holding it.

  - **Set-up.** The coin was kept out of staking until then. A temporary wallet on
    devnet2 received one key of the seed's wallet, and every other output of that key
    was locked.
  - **Locks are the lever.** A locked output is never offered for staking or combining,
    because every path goes through `AvailableCoins`, which skips locked coins
    (`wallet.cpp:3094` at `c43a6e82`). The wallet's reported weight matched the open set
    exactly. The same fact is usually a gap -- a coin cannot be protected from
    spending and still stake -- and here it was the tool.
  - **What it showed.** The rule works on both sides: block validation accepted the
    over-cap kernel, and the wallet's coin selection offered it (`pos/stake.cpp:137`).

- **A Sentinel epoch is decided by one announcement at its start, so an outage
  placed inside an epoch measures nothing.** A masternode announces its own
  liveness **once per epoch** (`net_processing.cpp:5802-5809`, guarded by
  `m_dsl_last_announced_epoch`), and a sentinel's verdict is set membership and
  nothing else: `r.status = responded.count(t) ? ONLINE : MISSED`
  (`pose_service_manager.cpp:218`). Once the answer is in, nothing later in that
  epoch takes it back.

  Measured 2026-09-11 (`dsl-outage-short-2026-09-11`, closed at 11712): five
  masternodes announced between 15:53:44 and 15:53:56Z and were stopped at
  16:15:17Z for 28 minutes, entirely inside epoch 486. The commitment at
  boundary 11688 is `committed` with `missedCount 0`, read the same on the seed
  and devnet2; every sentinel on 15 of the 16 hosts logged "0 marked missed"
  after accepting all 152 announcements. The run's own expectation -- "the
  register names exactly five" -- was **unreachable by the code**, and the run
  refuted its own hypothesis rather than finding a defect.

  Consequence for run design: an outage must cover the epoch's **announcement
  window** -- down before the base block, back after the cutoff -- or it is
  invisible to the Sentinel layer *and*, if placed after the DKG session, to the
  DKG as well, which separates nothing. E1b and E2 detected their nodes because
  they stopped them across boundaries. Whether "answered once in the hour" is
  the right measure rather than "served through the hour" is an audit question,
  not a measurement one (`v23-prep/finding-candidate-sentinel-lag.md`).

- **A node that is simply ABSENT never reaches `dkgBadVotesThreshold`, so a
  ban model built on that threshold is modelling the wrong branch.**
  `MarkBadMember` has nine call sites in `dkgsession.cpp` (312, 458, 624, 676,
  684, 838, 854, 877, 920) and is the sole writer of `CDKGMember::bad` (:1324).
  Exactly **one** consults the threshold (:676) and exactly **one** is reachable
  by a stopped daemon (:458, `m->contributions.empty()`, "did not send any
  contribution") -- and they are not the same site. The other seven all require
  the member to have transmitted a DKG message.

  It is not that :458 merely outruns the threshold: it **preempts** it.
  `VerifyAndComplain` runs a phase before `VerifyAndJustify`
  (`dkgsessionhandler.cpp:798` then `:807`), and `VerifyAndJustify`'s loop
  short-circuits on `if (m->bad) continue;` (:668-671) *before* the vote count at
  :672. An absent member's `badMemberVotes` are therefore never evaluated at all.
  Absence is judged by a single observer's own view of a single member, with no
  quorum-wide agreement and no threshold of any kind.

  The threshold is decisive only in the **asymmetric** case -- a member whose
  contribution *we* received but enough others did not, i.e. partial connectivity
  and mesh churn. That is precisely the ban-wave fingerprint recorded above, and
  it is a different scenario from an outage. For a restart storm the consequence
  is clean: the exclusion count is a function of quorum membership and outage
  span alone, and needs no bad-vote modelling.

  Two riders. Per-node marking is an **upper bound on punishment**, not a
  prediction -- local badness only clears that node's bit in its own premature
  commitment (:960-964), the commitment is abandoned below `minSize` (:966-969),
  and punishment follows the mined *final* commitment. And an absent node's bad
  bit also reaches peers through `badConnection` (assigned at `:496`, `:501` and
  `:506`), OR-ed into the outbound complaint bit at :527.

  Keep the two apart, because they are opposite kinds of source. `bad` does
  **two** things: it clears the member from *our own* `validMembers` (:961-963),
  which is what feeds the punishment, and it sets the complaint bit.
  `badConnection` does **only the second** -- so it is purely an input to *other*
  members' threshold branch, and never to the bitset that punishes. It is also
  spork-gated (`SPORK_23_QUORUM_POSE` for the whole path, and
  `SPORK_21_QUORUM_ALL_CONNECTED` for the not-connected case at :496) where :458
  is not, so assuming both sporks are on over-counts votes against absent nodes.

- **The bad-votes threshold is height-gated, and reading the flat field is wrong
  above the gate.** `GetDkgBadVotesThreshold` (`llmq/options.cpp:132-139`)
  returns `dkgBadVotesThresholdV2` at or above
  `consensus.nDkgBadVotesV2ActivationHeight` (devnet **7416**,
  `chainparams.cpp:680`). Only `llmq_400_60` declares one: **30 below the gate,
  300 at and above it**. At ~152 registered masternodes 300 bad votes cannot be
  cast, so above 7416 the *vote* route to `MarkBadMember` is dead for that
  profile while the contribution and complaint routes still work. The explorer's
  own `LLMQ_PROFILES` sat pinned to v22.1.4 long after the node took the
  mainnet-proportional fix -- `llmq_50_60` and `llmq_60_75` still read 3 where the
  node uses 40 and 48 -- so every round document snapshotted a punishment rule
  the node was not applying. Re-check the numbers against `params.h`, not against
  the comment that says where they came from.

- **`getblockstats` aborted on every proof-of-stake block until #166, and a
  script that turned the error into 0 measured the bug.** Its fee loop reached
  the coinstake, whose outputs exceed its inputs by the reward, and
  `MoneyRange()` on that "fee" became `Internal bug detected` -- the same class
  as the `getblock` verbosity-2 abort fixed in #55. A chain-wide fee sum built
  on it reported zero; rebuilt on `getblock <hash> 2`, which skips the
  coinstake, it reported 116,892,982 sat -- exactly the fees the chain has
  burned so far, since the coinstake does not yet collect them (an open
  decision, and a consensus change when it comes). With #166 the two paths
  agree to the satoshi (7277 = 7277 on a 22-transaction block); height 0 still
  errors on both, because genesis has no undo data. Count the errors in any
  RPC-driven sum, and never let a failed call contribute a zero.

## Verified facts about the node (`v22.1.x`; the devnet now runs v22.1.5)

The facts below were read from source at v22.1.4 (`7227180053`) and re-checked
against the tree that became v22.1.5. The version bump itself is only
`configure.ac`: it exists because eight backports shipped in one day under an
unchanged version string, and three different binaries reported v22.1.4 at
once. The string still does not identify a build -- compare `md5sum`.

### Four proof-of-stake rules from one rollout; three gated at 7560 on devnet, one ungated

All from the stake audit, shipped in one rollout on 2026-09-02 (`eb49a5c346`,
run `pos-consensus-gate-7560-rollout-2026-09-02`); the three gated ones keep
their mainnet and testnet heights unset until v23, when every gated consensus
change gets its height at once.

- **#162** a proof-of-stake block's nonce must be 0 (`CheckPosBlockNonce`,
  `bad-pos-nonce`). `AcceptBlockHeader` decides proof-of-work by height, so a
  header with a non-zero nonce entered the index and `CBlockIndex::IsProofOfStake()`
  -- which reads the nonce -- judged it by the wrong rule. **This one is
  deliberately NOT height-gated** -- an earlier version of this entry listed it
  with the 7560 gate, and that was wrong (found by the full-repo audit, Day 6,
  2026-09-07): `CheckPosBlockNonce` is `nHeight <= lastPowBlock ? true : nNonce
  == 0` (`validation.cpp:4007`), enforced in `ContextualCheckBlockHeader` from
  the first PoS height on every network, and `consensus/params.h` has no
  nonce-related activation parameter. The `validation.h` comment above it says
  why: leaving it optional is what is dangerous, and no block on any network
  violates it. Consequence: the "restart-brick reload" blocker of the
  2026-09-03 v23 pre-release audit is closed at T0 -- a non-zero-nonce PoS
  header never reaches the index.
- **#163** the coinbase's value is bounded by subsidy plus fees as
  `GetBlockTxOuts` computes them (`CheckPosCoinbaseValue`, inside
  `IsBlockValueValid`); it had no bound at all.
- **#164** the stake modifier is recomputed in `ConnectBlock` from the kernel
  the block staked (`StakeModifierFromKernel`). Until the gate every modifier
  on the chain is `Hash(32 zero bytes || previous modifier)` -- a function of
  height alone, verified by recomputation at three heights -- because the
  header-time write ran before `prevoutStake` was set. The first block at the
  gate seeds from its degenerate predecessor: no history changes and no reindex
  is needed, but every node must carry the rule before the gate.
- **#165** a proof-of-stake block's time must be strictly after its
  predecessor's (`CheckPosBlockTime`, `bad-pos-time`), not merely after the
  median of the last eleven, which lags the tip by most of an hour.
  History-compatible by measurement, not assumption: 5663 blocks, none
  violating, smallest gap 2 s.

Each rule is one pure function beside its gate, tested on both sides of the
height, with a negative control (rule compiled out: its own test fails and
nothing else does). Nothing observable changes at the gate itself, because
every existing block already satisfies all four; verification at 7560 is
therefore a non-event plus one reindex: one active chain past the gate on all
160 fleet instances (`fleet-chain-check2.sh` on the jump host, which knows the
16-host inventory and its non-root logins), and a reindex of a devnet2 copy on
the new binary reaching the network's tip hash -- the only visible proof that
the connect-time modifier is deterministic, since RPC does not expose it.

### The chain is proof-of-work to height 1000, then proof-of-stake

`GetBlockSubsidyHelper` pays 11,000,000 DFCN per PoW block and 500 after
`lastPowBlock` (1000 on devnet). Heights 1-900 are forced to `premineAddress`;
901-1000 reach the miner, which funded this devnet with ~1.1 billion DFCN.
`validation.cpp:2132` enforces the boundary in both directions (`pos-early` /
`pow-late`), so a fresh devnet cannot skip the PoW phase.

Block spacing is not comparable across the boundary, and after 1000 the chain
only advances while something stakes.

### Four bugs kept a devnet from ever starting

All fixed upstream: `defcon-project/defcon` #53, #54, #55.

Stale genesis constants; a genesis block that failed `CheckProofOfWork`
because Dash's nonce was mined for Dash's coinbase (re-mined, `nNonce = 0`,
hash `61f3bbd0…`); a `vSporkAddresses` entry in Dash's `y` format while devnet
uses prefix 55 (`P`), which still needs `-sporkaddr`; and the devnet genesis
block's `OP_RETURN` output colliding with the premine rule.

`getblock <hash> 2` also aborted on every PoS block with
`MoneyRange(fee)` -- a coinstake mints its reward, so inputs - outputs is
negative. Fixed in #55; that one affected mainnet too.

### The devnet ChainLock quorum: `LLMQ_400_60`, switching to `llmq_defcon` (Q60) at height 3240

The Q60 profile the whole project was built to test now exists in the node:
`LLMQ_DEFCON` (type 7), **60/44/41**, hourly DKG, `dkgBadVotesThreshold 48`.
Selected by the simulator at
github.com/minuszka/defcon-chainlock-pose-simulator; the decisive property is
`2*threshold > size` -- 82 > 60 -- which makes two disjoint signer sets, and so
a dual ChainLock under partition, impossible by construction.

**That guarantee is about ChainLocks, and it does not extend to commitments.**
`dkgsession.cpp:1108` bails out only once a member already holds two premature
commitments, so **two per member are accepted** -- the code says so itself at
:1156, "We only handle up to 2 commitments per member". `FinalizeCommitments`
groups them by `validMembers` alone (:1220) and needs `minSize` of them per
group (:1232), so one member's two commitments land in two different groups and
set its signer bit in both. Two competing final commitments with different
`validMembers` are therefore not arithmetically impossible on Q60; they require
44 of 60 members to double-sign, which is 73% collusion. That is a strong
economic barrier and a different kind of claim from the ChainLock one. Say Q60
is structurally immune to a **dual ChainLock**; do not say it is structurally
immune to divergent commitments.

What bounds the on-chain consequence is separate and worth stating with it:
divergent final commitments can exist on the wire, but only **one of them can
ever be mined** for a given `(llmqType, quorumHash)`. `GetNumCommitmentsRequired`
returns 0 once `HasMinedCommitment` is true, `ProcessBlock` rejects a second as
`bad-qc-not-allowed` (`blockprocessor.cpp:200-202`) and `ProcessCommitment` as
`bad-qc-dup` (`:277-280`). So at most one `validMembers` bitset is ever applied,
and therefore **only one of two competing commitments can punish anybody** --
the divergence is a signing-layer fact, not a doubled PoSe penalty.

The switchover follows the simulator audit's design: a single, one-way,
height-only resolver (`llmq::GetChainLocksLLMQType`) that both signing and
verification use, keyed on the CLSIG's signed height. Below
`nChainLocksV2ActivationHeight` (devnet: **3240**) everything is and remains
`llmq_400_60`; at and above it, `llmq_defcon`. Historical locks stay
verifiable forever -- the CbTx best-CL consensus check and both RPC verifiers
funnel through the same one line in `VerifyChainLock`.

Two rollout constraints, both enforced in code: quorum formation for the new
type is gated to `(signingActiveQuorumCount+1)*dkgInterval` = 120 blocks
before activation (devnet: 3120), so quorums exist when the resolver flips;
and **a commitment of a type old binaries do not know forks them off**, so
every daemon must run the new binary before height 3120. `getbestchainlock`
reports the resolved profile name.

### The pre-Q60 history: `LLMQ_DEVNET`, then `LLMQ_400_60`

`src/chainparams.cpp:634` originally set `llmqTypeChainLocks = LLMQ_DEVNET`;
upstream #54 changed devnet to the mainnet profile (`LLMQ_400_60`,
1,000,000 DFCN collateral, mainnet staking ranges).
Its parameters (`src/llmq/params.h:270-288`):

```
size 12 / minSize 7 / threshold 6 / dkgBadVotesThreshold 7
useRotation = false
dkgInterval = 24 blocks  ->  one DKG round per hour at 2.5 min blocks
```

Consequence: the devnet baseline is **not** the mainnet baseline. Profile
parameters therefore live in explorer config keyed by `llmqName` and are
snapshotted onto each round document — never hardcoded, never inferred.

### A round that does not form has no `quorumHash`

If the DKG fails, no commitment is mined, so `quorum listextended` simply does
not list the round. There is no hash to key an upsert on — yet these rows are
the entire point of the project.

So the collector reconstructs the **expected schedule** and matches observations
against it. The formula is taken from the node itself
(`src/rpc/quorums.cpp:320`):

```
quorumHeight = tipHeight - (tipHeight % dkgInterval) + quorumIndex
```

Idempotency key is synthetic:

```
roundKey = `${llmqType}:${expectedHeight}:${quorumIndex}`
```

The reconstruction runs for **every** quorum type this devnet forms --
`llmq_50_60` (interval 24), `llmq_60_75` (48) and `llmq_400_60` (72) -- not
only the ChainLock profile. Tracking one type hid real failures for months of
chain: a 57-block experiment window contained no decided `llmq_400_60` round at
all, while `llmq_50_60` had closed twice inside it and punished 55 members.
Streaks and medians are computed per profile; blending three interleaved
schedules invents streaks no type ever had.

**`quorum listextended` takes a height, not a count,** and returns exactly
`signingActiveQuorumCount` quorums per type
(`ScanQuorums(type, pblockindex, signingActiveQuorumCount)`, `rpc/quorums.cpp`).
So a commitment older than the oldest one it still reports has left the RPC's
reach: absence there means "cannot see", not "did not happen". A profile added
to the collector later starts mid-window, and its oldest scheduled height would
otherwise be written as a failure that never occurred. Such heights are left
out of the record entirely -- `absenceIsEvidence()` in `domain/dkgSchedule.ts`.

**A gated profile has no rounds below its formation gate.** The node refuses
to form a consensus-added type below
`activation - (signingActiveQuorumCount + 1) * dkgInterval` (for `llmq_defcon`:
3120), so a scheduled height under the gate is not a failed round -- no session
ever ran, by rule. The collector once wrote 11 `failed` rows for that era and
inflated `consecutiveFailures` on the first real round (3120, formed at health
1.00, "11 straight failures"). Profiles now carry `formationGateHeight`
(`isSchedulable()` in `domain/dkgSchedule.ts`); heights below it stay out of
the record, exactly like heights beyond the RPC window.

`quorumHash` becomes an optional field, populated only when the round formed.
Upserts use a `unique` index on `roundKey` plus `$setOnInsert` for immutable
fields — the same pattern as the production ban-event collector
(`masternodePoller.service.ts:72-116`, `eventKey`), which was audited and
produces zero duplicates across restarts. Do not deviate.

### `previousConsecutiveDKGFailures` will not be in the output

`src/rpc/quorums.cpp:192` gates it behind `quorum->params.useRotation`.
`LLMQ_DEVNET` (and Q60) are **not** rotated, so the field is absent. Derive
consecutive failures from the reconstructed schedule instead.

### `-llmqdevnetparams` cannot express Q60

`src/chainparams.cpp:732-740`:

```cpp
params->size = size;
params->minSize = threshold;          // not independently settable
params->threshold = threshold;
params->dkgBadVotesThreshold = threshold;
```

`60:41` yields `60/41/41/41`; the intended `minSize = 44` is unreachable. Same
limitation as the regtest `-llmqtestparams` override. This is why Q60 shipped
as a first-class profile (`llmq_defcon`) instead of an override.

### `quorum dkgstatus` is nearly empty on a non-masternode

The useful parts (`quorumConnections`, session phases) are guarded by
`node.mn_activeman`. Our node is not a masternode, so live DKG phase telemetry
is out of scope — observation is post-hoc, which is sufficient for the three
questions the project must answer.

### Which RPC returns what

| RPC | Returns |
|---|---|
| `quorum list [count]` | quorum hashes per LLMQ type |
| `quorum listextended [count]` | adds `numValidMembers`, `healthRatio`, `minedBlockHash`, `quorumIndex` |
| `quorum info <llmqType> <quorumHash> [includeSkShare]` | `height`, `type`, `quorumHash`, `quorumIndex`, `minedBlock`, `members[]` (`proTxHash`, `service`, `pubKeyOperator`, `valid`), `quorumPublicKey` |
| `protx diff <baseHeight> <height>` | the simplified MN list at `height` (`mnList[]`: `proRegTxHash`, `confirmedHash`, `isValid`, ...). The **only** RPC that exposes `confirmedHash`; `protx list registered true` omits it. Base must be >= 1 |
| `quorum dkginfo [proTxHash]` | `next_dkg`, and per profile whether `proTxHash` sits in the upcoming quorum -- but `known: false` on every chain this tree runs, because below v20 the selection needs the unmined cycle base block hash |

### A quorum's members are a pure function of its base block

`quorumHash` **is** the hash of the cycle base block (`getblockhash H` for the
quorum listed at `creationHeight` H -- two profiles formed at 8304 share the
hash `6fb2178e…`). For a non-rotated profile below v20 -- every profile on every
network this tree runs, since `V20Height` is `numeric_limits<int>::max()` in
`chainparams.cpp` -- `ComputeQuorumMembers` (`llmq/utils.cpp`) takes the MN
list *after* block H and `CalculateQuorum` (`evo/deterministicmns.cpp:283`)
scores each valid, confirmed node with a **single** SHA256 over
`SHA256(proTxHash‖confirmedHash) ‖ SHA256d(uint8(llmqType) ‖ blockHash)`, all in
internal byte order, sorted descending as 256-bit little-endian integers, top
`size`. `confirmedHash` is the hash of block `registeredHeight + 1`
(`nMasternodeMinimumConfirmations = 1`). `isValid` is `!IsBanned()`, which
includes the DSL ban.

The explorer reproduces this in `simulator/quorumMemberSelection.ts`, verified
**member order included** against four formed devnet quorums (fixture beside
the test, read 2026-09-05 at tip 8320) with a negative control. Consequence: the
quorum whose DKG is running has a fully determined member list from the moment
its base block is mined, and `simulator/formingQuorum.ts` names it -- but only
after reproducing the last formed quorum of the same profile first. A
selection that cannot reproduce a committed quorum is not trusted with the
forming one. Before the base block is mined the members are undefined, not
merely unknown: the hash is the input.

`quorum info` does **not** return `numValidMembers` or `healthRatio`; those come
from `listextended`.

### Devnet masternode collateral is 1,000,000 DFCN — since the parity change

`src/chainparams.cpp:575` — `regularMnCollateral = 1000000 * COIN`, identical to
mainnet (`:232`). It was `1000 * COIN` before #56 made devnet match mainnet
consensus in full; funding 80 masternodes therefore costs **80,000,000 DFCN**,
not 80,000. Re-check this line before any funding run: the old figure is the
kind of number that silently under-funds every collateral in the batch.

## Event-time observation (ZMQ) and block-exact history (`protx listdiff`)

Both are additions to, not replacements of, the pollers. The pollers reconcile.

- **ZMQ is enabled on the seed node only, bound to `127.0.0.1:28332`** with
  `hashblock`, `hashchainlock`, `hashtx`, `sequence`. The PUB socket has no
  authentication of any kind. `sequence` is not optional: the socket drops
  silently at the high-water mark, and the per-topic sequence numbers are what
  make a lost message detectable instead of merely suspected. Gaps are stored
  as data (`ObservationGap`), never swallowed.

- **The hash frames arrive in RPC display order — do not reverse them.**
  Reversing (the usual internal-vs-display convention) was tried first and
  produced hashes that matched no indexed block. Verified against blocks
  1382-1385 on the live devnet.

- **Notifications are stored raw and immutable** (`NodeObservation`), and the
  fields the views read are derived in a separate step. When the byte order
  turned out to be wrong, the 23 stored rows were corrected by re-deriving the
  hash from `payloadHex` — the reason to keep raw evidence at all.

- **`protx listdiff <baseHeight> <targetHeight>` takes heights, not hashes**
  (`src/rpc/evo.cpp:1604`), and reports only changed fields, with their *new*
  values. That is enough to name a transition without holding previous state:
  `PoSeBanHeight` with a height means the ban just landed, `-1` means revival.

- **PoSe penalty decay is not an event.** It falls by one per block, so every
  penalised node appears in every single diff; logging that would bury one ban
  wave under thousands of rows. Only an increase — a missed duty — is recorded.
  The walker seeds its penalty baseline from one diff against the start of the
  chain, or a restart reads each node's first change as an increase and invents
  a missed duty.

- **ChainLock event times cannot be validated with no masternodes registered.**
  No quorum, no CLSIG, so `hashchainlock` never fires. What is verified so far
  is block first-sight; the lock path waits on the fleet.

- **`quorum dkgsimerror` is NOT gated to regtest** (`src/rpc/quorums.cpp:749`) —
  only the help text warns. It sets a global error rate on the node it is called
  on and does not reset itself, so a forgotten call keeps that masternode
  misbehaving into later rounds. Use it only from a script that sets, runs and
  resets, and never expose it through the explorer API.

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
[`docs/MONGO_BACKUP_RUNBOOK.md`](docs/MONGO_BACKUP_RUNBOOK.md). The archives hold non-public host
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

## Gotchas

- `.env` with CRLF breaks `set -a; . ./.env` on Linux (`$'\r': command not
  found`). `.gitattributes` forces LF; keep it that way.
- The workspace folder name contains a space (`devnet .deftrack`) — quote paths.
- The planning-docs folder is named with 19 exclamation marks. In `.gitignore`
  the leading `!` must be escaped (`\!!!...`) or git reads it as a negation.

# Operational notes earned the hard way

Moved here from `CLAUDE.md` on 2026-12-07 without rewording; `CLAUDE.md` keeps the index.

Read this before touching the fleet, a daemon, a wallet, staking, a build or a roll.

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

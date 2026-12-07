# Measurement caveats that are easy to get wrong

Moved here from `CLAUDE.md` on 2026-12-07 without rewording; `CLAUDE.md` keeps the index.

Read this before designing a run or reading its result.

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

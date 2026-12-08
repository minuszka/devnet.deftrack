# Verified facts about the node

Moved here from `CLAUDE.md` on 2026-12-07 without rewording; `CLAUDE.md` keeps the index.

Read this before reasoning about consensus rules, LLMQ parameters, the DKG schedule or an RPC's output.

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

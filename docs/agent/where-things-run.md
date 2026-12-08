# Where things run, and why the masternode count matters

Moved here from `CLAUDE.md` on 2026-12-07 without rewording; `CLAUDE.md` keeps the index.

**Dated note, 2026-12-07.** Since 2026-11-23 the devnet has 122 registered masternodes: 121 on 13 fleet hosts and one test masternode on the explorer VPS; three hosts left the devnet. The text below describes the 152-masternode, 16-host network and is kept for its reasoning. By the formulas below, at 122 registered the PoSe ceiling is 122, one DKG exclusion costs 80, and two exclusions ban when they are at most 38 blocks apart. Only `llmq_defcon` forms on the devnet now.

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

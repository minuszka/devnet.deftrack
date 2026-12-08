import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The second staking daemon on the seed machine.
 *
 * Its wallet is not the seed's, so until it was read its payout script
 * belonged to no host and its blocks counted as unattributed -- and `byHost`
 * withholds its concentration index entirely while any producer is unmapped.
 * These cases pin the three things that gap taught: the peer's scripts join
 * the seed's own rather than forming a host of their own, a peer that cannot
 * be read leaves the previous list standing instead of publishing a short one,
 * and a deployment without a peer behaves exactly as it did before.
 */
const state = vi.hoisted(() => ({
  call: vi.fn(),
  callWallet: vi.fn(),
  getBlockCount: vi.fn(),
  peerCall: vi.fn(),
  peerCallWallet: vi.fn(),
  peerCtorArgs: vi.fn(),
  logs: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
  hostUpdateOne: vi.fn(),
  observationBulkWrite: vi.fn(),
  peerRpc: undefined as Record<string, unknown> | undefined,
}));

vi.mock('../config.js', () => ({
  config: {
    stake: { minValue: 10_000, maxValue: 12_500_000 },
    // A getter, so a case can turn the peer on and off between ticks.
    get peerRpc() {
      return state.peerRpc;
    },
  },
}));
vi.mock('../utils/logger.js', () => ({ logger: state.logs }));
vi.mock('./rpc.service.js', () => ({
  rpc: { call: state.call, callWallet: state.callWallet, getBlockCount: state.getBlockCount },
  RpcService: class {
    call = state.peerCall;
    callWallet = state.peerCallWallet;
    constructor(...args: unknown[]) {
      state.peerCtorArgs(...args);
    }
  },
}));
vi.mock('../models/HostStatus.js', () => ({
  HostStatus: { updateOne: state.hostUpdateOne },
}));
vi.mock('../models/StakeScriptObservation.js', () => ({
  StakeScriptObservation: { bulkWrite: state.observationBulkWrite },
}));
vi.mock('./localClock.service.js', () => ({
  localClockService: { current: async () => 0 },
}));

import { SeedStatusService } from './seedStatus.service.js';

function written(): Record<string, unknown> {
  const [, update] = (state.hostUpdateOne.mock.calls[0] ?? []) as [unknown, Record<string, any>];
  return update?.$set ?? {};
}

/** Every host the append-only sightings were written under, and their scripts. */
function sightings(): Array<{ host: string; script: string }> {
  const [ops] = (state.observationBulkWrite.mock.calls[0] ?? []) as [Array<any>];
  return (ops ?? []).map((op) => ({
    host: op.updateOne.update.$setOnInsert.host,
    script: op.updateOne.update.$setOnInsert.script,
  }));
}

const SEED_SCRIPT = `21${'a'.repeat(66)}ac`;
const PEER_SCRIPT = `21${'b'.repeat(66)}ac`;
const seedOutput = { amount: 11_000_000, scriptPubKey: SEED_SCRIPT, address: 'Pseed' };
const peerOutput = { amount: 10_000_000, scriptPubKey: PEER_SCRIPT, address: 'Ppeer' };

const PEER_CONFIG = { host: '127.0.0.1', port: 19_800, user: 'u', pass: 'p', timeoutMs: 1000 };

type Wallets = Record<string, readonly unknown[] | Error>;

/**
 * One daemon's loaded wallets: each name maps to its unspent outputs, or to the
 * error its `listunspent` throws. `listwallets` answers with the names in
 * order, and `getpeerinfo` (the seed only) with no peers. `lookups` answers
 * `getaddressinfo` per wallet and address.
 */
function daemon(
  call: ReturnType<typeof vi.fn>,
  callWallet: ReturnType<typeof vi.fn>,
  wallets: Wallets | Error,
  lookups: Record<string, Record<string, string>> = {}
): void {
  call.mockImplementation(async (method: string) => {
    if (method === 'listwallets') {
      if (wallets instanceof Error) throw wallets;
      return Object.keys(wallets);
    }
    if (method === 'getpeerinfo') return [];
    throw new Error(`unaddressed wallet call ${method}`);
  });
  callWallet.mockImplementation(async (wallet: string, method: string, params: unknown[]) => {
    const held = wallets instanceof Error ? undefined : wallets[wallet];
    if (held === undefined) throw new Error(`no wallet ${wallet}`);
    if (method === 'listunspent') {
      if (held instanceof Error) throw held;
      return held;
    }
    if (method === 'getaddressinfo') {
      const pubkey = lookups[wallet]?.[params[0] as string];
      if (!pubkey) throw new Error('Invalid or non-wallet transaction id');
      return { pubkey };
    }
    throw new Error(`unexpected wallet call ${method}`);
  });
}

const seed = (wallets: Wallets | Error, lookups?: Record<string, Record<string, string>>) =>
  daemon(state.call, state.callWallet, wallets, lookups);
const peer = (wallets: Wallets | Error, lookups?: Record<string, Record<string, string>>) =>
  daemon(state.peerCall, state.peerCallWallet, wallets, lookups);

beforeEach(() => {
  for (const fn of Object.values(state.logs)) fn.mockReset();
  for (const fn of [
    state.call,
    state.callWallet,
    state.getBlockCount,
    state.peerCall,
    state.peerCallWallet,
    state.peerCtorArgs,
    state.hostUpdateOne,
    state.observationBulkWrite,
  ]) {
    fn.mockReset();
  }
  state.peerRpc = undefined;
  state.getBlockCount.mockResolvedValue(9985);
  state.hostUpdateOne.mockResolvedValue({});
  state.observationBulkWrite.mockResolvedValue({});
  seed({ devnet: [seedOutput] });
});

describe('a second staking daemon on the same machine', () => {
  it('folds its payout scripts into the seed host rather than a host of its own', async () => {
    state.peerRpc = PEER_CONFIG;
    peer({ devnet2: [peerOutput] });

    await new SeedStatusService().tick();

    // One machine, one row: the peer never becomes a ninth host.
    expect(state.hostUpdateOne).toHaveBeenCalledTimes(1);
    expect(state.hostUpdateOne.mock.calls[0]![0]).toEqual({ host: 'seed' });
    expect(written().stakeScripts).toEqual([SEED_SCRIPT, PEER_SCRIPT].sort());

    // And the sightings the attribution actually reads carry both, under seed.
    expect(sightings().map((s) => s.host)).toEqual(['seed', 'seed']);
    expect(sightings().map((s) => s.script).sort()).toEqual([SEED_SCRIPT, PEER_SCRIPT].sort());
  });

  it('is read through its own endpoint, with its own metric names', async () => {
    state.peerRpc = PEER_CONFIG;
    peer({ devnet2: [] });

    await new SeedStatusService().tick();

    expect(state.peerCtorArgs).toHaveBeenCalledWith(PEER_CONFIG, 'peer:');
    expect(state.peerCallWallet).toHaveBeenCalledWith('devnet2', 'listunspent', [0, 9_999_999]);
    // Through the peer's client, never the seed's.
    expect(state.callWallet).not.toHaveBeenCalledWith('devnet2', expect.anything(), expect.anything());
  });

  it('leaves the payout scripts alone when the peer does not answer', async () => {
    // The distinction the seed's own fields already make: a peer that failed is
    // not a peer with no keys. Publishing the seed's list alone would be a
    // payout list short by a producer, and the measurement would read that
    // producer's blocks as unattributed for as long as the row stood.
    state.peerRpc = PEER_CONFIG;
    peer(new Error('socket hang up'));

    await new SeedStatusService().tick();

    const set = written();
    expect(set).not.toHaveProperty('stakeScripts');
    // Everything that was read is still written, and the failure is stated.
    expect(set.height).toBe(9985);
    expect(set.peers).toBe(0);
    expect(state.logs.warn).toHaveBeenCalledWith(expect.stringContaining('peer daemon wallets not fully read'));
  });

  it('still records what it did see when the peer is down', async () => {
    // The append-only half is not gated on completeness: a sighting says a host
    // really held that script at that height, and a missing one is a gap rather
    // than a wrong answer.
    state.peerRpc = PEER_CONFIG;
    peer(new Error('socket hang up'));

    await new SeedStatusService().tick();

    expect(sightings()).toEqual([{ host: 'seed', script: SEED_SCRIPT }]);
  });
});

describe('a deployment with no second daemon', () => {
  it('never builds a peer client and reports exactly what it did before', async () => {
    // The negative control. If this passed with the peer configured too, the
    // cases above would prove nothing about where the extra script came from.
    state.peerRpc = undefined;

    await new SeedStatusService().tick();

    expect(state.peerCtorArgs).not.toHaveBeenCalled();
    expect(state.peerCall).not.toHaveBeenCalled();
    expect(state.peerCallWallet).not.toHaveBeenCalled();
    expect(written().stakeScripts).toEqual([SEED_SCRIPT]);
  });

  it('stays off when a port is named but credentials are not', async () => {
    state.peerRpc = { host: '127.0.0.1', port: 19_800, user: '', pass: '', timeoutMs: 1000 };

    await new SeedStatusService().tick();

    expect(state.peerCtorArgs).not.toHaveBeenCalled();
    expect(written().stakeScripts).toEqual([SEED_SCRIPT]);
  });
});

/**
 * More than one wallet loaded on a daemon.
 *
 * The minter stakes from every loaded wallet, and the node refuses an
 * unaddressed wallet call as soon as there are two -- "Wallet file not
 * specified". From 2026-12-04 to 2026-12-07 the InstantSend runs kept a wallet
 * of their own loaded beside each daemon's, and both reads failed on every
 * pass for about 62 hours, 355 refusals in the explorer's journal. The current
 * view stood still the whole time; a key that started staking in that window
 * would have left its blocks unattributed.
 */
describe('more than one wallet loaded on a daemon', () => {
  const IS_SCRIPT = `21${'c'.repeat(66)}ac`;
  const PEER_IS_SCRIPT = `21${'d'.repeat(66)}ac`;
  const isOutput = { amount: 10_500_000, scriptPubKey: IS_SCRIPT, address: 'Pis' };

  it('reads every loaded wallet through its own endpoint and folds them into one list', async () => {
    seed({ devnet: [seedOutput], 'is-run': [isOutput] });

    await new SeedStatusService().tick();

    expect(state.callWallet).toHaveBeenCalledWith('devnet', 'listunspent', [0, 9_999_999]);
    expect(state.callWallet).toHaveBeenCalledWith('is-run', 'listunspent', [0, 9_999_999]);
    // Never the unaddressed call the node refuses with two wallets loaded.
    expect(state.call).not.toHaveBeenCalledWith('listunspent', expect.anything());
    expect(written().stakeScripts).toEqual([SEED_SCRIPT, IS_SCRIPT].sort());
    expect(sightings().map((s) => s.script).sort()).toEqual([SEED_SCRIPT, IS_SCRIPT].sort());
  });

  it('does the same for the peer daemon, under the seed host', async () => {
    state.peerRpc = PEER_CONFIG;
    peer({
      devnet2: [peerOutput],
      'is-run': [{ amount: 10_500_000, scriptPubKey: PEER_IS_SCRIPT, address: 'Ppis' }],
    });

    await new SeedStatusService().tick();

    expect(written().stakeScripts).toEqual([SEED_SCRIPT, PEER_SCRIPT, PEER_IS_SCRIPT].sort());
    expect(state.logs.warn).not.toHaveBeenCalled();
  });

  it('asks the wallet that holds an output for its key', async () => {
    // getaddressinfo is a wallet call too: unaddressed it is refused the same
    // way, and addressed to the wrong wallet it does not know the key.
    const pubkey = `03${'e'.repeat(64)}`;
    seed(
      { devnet: [seedOutput], 'is-run': [{ amount: 10_500_000, scriptPubKey: '76a914ab88ac', address: 'Pkeyed' }] },
      { 'is-run': { Pkeyed: pubkey } }
    );

    await new SeedStatusService().tick();

    expect(state.callWallet).toHaveBeenCalledWith('is-run', 'getaddressinfo', ['Pkeyed']);
    expect(state.callWallet).not.toHaveBeenCalledWith('devnet', 'getaddressinfo', expect.anything());
    expect(written().stakeScripts).toEqual([SEED_SCRIPT, `21${pubkey}ac`].sort());
  });

  it('shares one lookup budget between a daemon\'s wallets', async () => {
    // Loading a second wallet must not double the RPC calls one pass may make.
    const keyed = (prefix: string) =>
      Array.from({ length: 40 }, (_, i) => ({ amount: 10_500_000, scriptPubKey: '76a914ab88ac', address: `${prefix}${i}` }));
    seed({ devnet: keyed('Pa'), 'is-run': keyed('Pb') });

    await new SeedStatusService().tick();

    const lookups = state.callWallet.mock.calls.filter((c) => c[1] === 'getaddressinfo');
    expect(lookups).toHaveLength(60);
  });

  it('leaves the list alone when one of the wallets does not answer, and keeps what it did see', async () => {
    seed({ devnet: [seedOutput], 'is-run': new Error('socket hang up') });

    await new SeedStatusService().tick();

    expect(written()).not.toHaveProperty('stakeScripts');
    expect(sightings()).toEqual([{ host: 'seed', script: SEED_SCRIPT }]);
  });

  it('treats no loaded wallet as not read, not as a daemon with no keys', async () => {
    // Its recent blocks still paid the keys it staked with, and the live window
    // attributes from this list: emptying it would orphan them.
    seed({});

    await new SeedStatusService().tick();

    expect(state.callWallet).not.toHaveBeenCalled();
    expect(written()).not.toHaveProperty('stakeScripts');
    expect(written().peers).toBe(0);
  });

  it('treats a wallet list that did not answer as not read', async () => {
    seed(new Error('Work queue depth exceeded'));

    await new SeedStatusService().tick();

    expect(written()).not.toHaveProperty('stakeScripts');
    expect(state.logs.info).toHaveBeenCalledWith(expect.stringContaining('wallets not fully read'));
  });
});

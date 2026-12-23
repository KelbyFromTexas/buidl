// The player's wallet, as a game sees it. A game never touches a key or a transaction: it asks, the app shows the
// player what is asked outside the game's frame, and the answer comes back. Nothing here ever throws.
const amountText = (v) => (typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('en', { useGrouping: false, maximumFractionDigits: 9 }) : String(v ?? ''));
const text = (v, max) => (v === undefined || v === null ? undefined : String(v).slice(0, max));

/** @param {((ask: object) => Promise<object>) | undefined} ask */
export function createWallet(ask, changed = () => {}) {
  const wallet = {
    address: null, network: null, sol: 0, tokens: [], session: null, shop: null,
    get connected() { return wallet.address !== null; },
    get nfts() { return wallet.tokens.filter((t) => t.nft); },
    amount: (mint) => Number(wallet.tokens.find((t) => t.mint === mint)?.amount ?? 0),
    holds: (mint, min = 1) => wallet.amount(mint) >= min,
    // the game's own token, set up by its owner: ids only, the prices and the receiver are not the game's to choose
    get balance() { return wallet.shop ? wallet.amount(wallet.shop.mint) : 0; },
    owns: (item) => wallet.shop?.owned?.[item] ?? 0,
    open: (door) => wallet.shop?.open?.[door] === true,
    prove: () => go({ do: 'prove' }),
    buy: (item) => go({ do: 'buy', id: text(item, 30) }),
    use: (item) => go({ do: 'use', id: text(item, 30) }),
    claim: (reward) => go({ do: 'claim', id: text(reward, 30) }),
    burn: ({ amount, mint = wallet.shop?.mint, note } = {}) => go({ do: 'burn', amount: amountText(amount), mint: text(mint, 60), note: text(note, 80) }),
    connect: () => go({ do: 'connect' }),
    refresh: () => go({ do: 'refresh' }),
    send: ({ to, amount, mint, note } = {}) => go({ do: 'send', to: text(to, 60), amount: amountText(amount), mint: text(mint, 60), note: text(note, 80) }),
    startSession: ({ to, limit, mint, minutes = 30, note } = {}) => go({ do: 'session', to: text(to, 60), amount: amountText(limit), mint: text(mint, 60), minutes: Number(minutes) || 30, note: text(note, 80) }),
    spend: (amount) => go({ do: 'spend', amount: amountText(amount) }),
    endSession: () => go({ do: 'end' }),
  };
  async function go(what) {
    if (!ask) return { ok: false, error: 'There is no wallet here' };
    let r;
    try { r = await ask(what); } catch (e) { r = { ok: false, error: String(e?.message ?? e) }; }
    if (r?.state) {
      const { address, network, sol, tokens, session, shop } = r.state;
      Object.assign(wallet, { address: address ?? null, network: network ?? null, sol: Number(sol ?? 0), tokens: Array.isArray(tokens) ? tokens : [], session: session ?? null, shop: shop ?? null });
      changed(wallet);
    }
    return { ok: r?.ok === true, ...(r?.error ? { error: String(r.error) } : {}), ...(r?.warning ? { warning: String(r.warning) } : {}), ...(r?.signature ? { signature: r.signature } : {}) };
  }
  return wallet;
}

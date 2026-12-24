import { useEffect, useState } from 'react';
import { api, type Pool } from './api.ts';

const usd = (n: string) => `$${(Math.floor(Number(n) * 100) / 100).toFixed(2)}`; // never more than there is

/** What the main token has paid in for everybody's free wishes. Shows nothing on a site without one. */
export function FreeWishes() {
  const [p, setP] = useState<Pool | null>(null);
  useEffect(() => { api.pool().then(setP, () => {}); }, []);
  if (!p) return null;
  const from = p.coin ? `$${p.coin.symbol}` : 'BUIDL’s main token';
  return (
    <p className="muted" data-free-wishes>
      <strong>Free wishes: {usd(p.left)} {p.all ? 'in the pool' : 'left'}.</strong> Every trade of {from} pays into them, and they pay for nothing else.{' '}
      {p.all ? '' : p.open ? `One person can use up to ${usd(p.day)} a day${p.mine === null ? '' : `; you have used ${usd(p.mine)} today`}.` : Number(p.left) >= 0.02 ? 'They are not open yet.' : 'They open again when more has come in.'}
      {p.wallet && <> <a href={`https://solscan.io/account/${p.wallet}`} target="_blank" rel="noreferrer">See the wallet</a></>}
    </p>
  );
}

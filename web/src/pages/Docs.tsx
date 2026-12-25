import { useEffect, useState, lazy, Suspense, type ReactNode } from 'react';
import '../sitewide-docs-tools.css';
import { FreeWishes } from '../FreeWishes.tsx';
import { Link, navigate, useSearch } from '../router.tsx';
import { startTour } from '../tour-state.ts';
const Academy = lazy(() => import('../learn/Academy.tsx').then(m => ({default:m.Academy})));
import { GenreModsCatalog } from '../GenreModsCatalog.tsx';

const A = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>;

/** How everything works, in the order somebody meets it. The numbers follow server/launch.ts, pump.ts, packs.ts, builders.ts and keys.ts. */
const PARTS: [string, string, ReactNode][] = [
  ['start', 'What BUIDL is', <>
    <p>BUIDL is a place to make 3D multiplayer games in the browser. You start in an open field with a genie beside you, tell her what you want, and the game changes. Friends join with a link. Nobody installs anything.</p>
    <p>A game can also have a token. Launching one is optional. When people trade it, part of the fee goes back into the game.</p>
    <ol>
      <li><Link href="/create">Start a game</Link> as a guest, with Google or email, or with a Solana wallet.</li>
      <li>Shape it: ask the genie, edit the world by hand, or write code.</li>
      <li>Publish it and share the link.</li>
      <li>If you like, launch its token from the studio.</li>
    </ol>
  </>],
  ['account', 'Accounts and wallets', <>
    <p>You can start without signing in, and make one wish; sign in to make more. A guest account lives in your browser. If you sign out of it, its games cannot be recovered, so add a wallet, Google or an email first if you want to keep them.</p>
    <p>Any Solana browser wallet can sign in. You sign a sentence that names this site; that costs nothing and moves nothing. An account can hold up to 5 wallets.</p>
    <p>BUIDL never holds your wallet’s key. Every payment, launch and trade is shown to you first, outside the game’s own window, and happens only when you approve it in your wallet.</p>
    <p><strong>Never type a seed phrase into a game.</strong> Neither BUIDL nor a game on it ever needs one.</p>
  </>],
  ['genie', 'The genie', <>
    <p>The genie runs around in your game and works on it with you. Ask in plain words: “make it night”, “add a ring race”, “let me ride a snowboard”. Small changes, such as speed, weather or a few trees, happen almost at once. Bigger ones take longer, because she builds them and then plays the game to test it before keeping the change.</p>
    <ul>
      <li>Every change is a version. You can go back to any of them.</li>
      <li>A feature she builds that can stand alone, such as a race, goes into your library, and you can add it to your other games.</li>
      <li>She never signs anything, never holds money and cannot launch or trade a token.</li>
    </ul>
    <p>Her work is paid for from daily wishes or from the game’s own budget. Bigger wishes use more of a budget than small ones. Wishes are open to a limited group for now; everything you can do by hand is open to everybody.</p>
    <FreeWishes />
  </>],
  ['genre-mods', 'Genre mod library', <><p>Find all built-in gameplay foundations in the <Link href="/packs">Packs marketplace</Link>, choose a starter bundle, and bring it into Create.</p><GenreModsCatalog/></>],
  ['realistic-graphics', 'Premium 3D graphics', <>
    <p>Every new project starts in the open field. Build an underground facility with the interior material and lighting APIs; the facility reference remains available in the developer source. No AI request is needed to create a world.</p>
    <p>The built-in curated library includes openly licensed industrial models and damaged-concrete PBR maps. Game code can use <code>world.curated.list()</code> to inspect the available assets, and loads them only when they are requested. The runtime uses local, pinned asset files, not a paid asset-generation service.</p>
    <p>Use the same art direction and gameplay on every device, with adaptive rendering on weaker displays. Genie should match the requested genre and visual style rather than force photorealism into every game. New full-game builds receive a gameplay and visual QA pass; failed candidates keep the previous working game.</p>
  </>],
  ['large-worlds', 'Large playable worlds', <>
    <p>New projects start with up to 1,000 square miles of streamed geography. Existing compact games stay small. The Far Meridian developer reference illustrates distant survey-station travel; build your own from the <Link href="/create?mode=manual">open field</Link>.</p>
    <p>Only nearby terrain and region props stream into the scene. Coordinates remain absolute, collision is independent of graphics quality, and distant local visuals can be culled without losing room state. Large-world character movement is supported; full-map rigid-body terrain and larger multiplayer seat counts are not.</p>
  </>],
  ['studio', 'The studio', <>
    <p>The studio is your game, on the whole screen. Type a wish on the line at the bottom (press Enter in the game to get there) and the genie answers above her head. Everything else is behind the <b>⋯</b> button beside it:</p>
    <dl>
      <dt>Edit world</dt><dd>Place, move and change things by hand.</dd>
      <dt>Library</dt><dd>Your models, pictures, sounds and features.</dd>
      <dt>Code</dt><dd>The whole game as code, if you want to write it yourself.</dd>
      <dt>Builders</dt><dd>Invite up to 10 people to build with you. They can edit, test and restore versions. Only the owner can publish or manage money and tokens. Builders can use the game’s budget for wishes only if the owner allows it, up to a daily limit.</dd>
      <dt>History</dt><dd>Every version, and the way back.</dd>
      <dt>Wish board</dt><dd>Players suggest ideas and vote. You choose which to grant.</dd>
      <dt>Budget</dt><dd>What the game has for its genie, and what it has used.</dd>
      <dt>Token</dt><dd>Launch a token, see how it is doing and collect its fees.</dd>
    </dl>
    <p>Your draft stays private until you publish it. Players always see the published version, so you can keep working without breaking their game.</p>
  </>],
  ['multiplayer', 'Playing together', <>
    <p>Every game is multiplayer from the start, with up to 24 players in a room. You choose the room size and whether the game is open or invite only. Public rooms are listed in the game’s lobby. Private room codes never are.</p>
    <p>One player’s browser runs the shared world for the room, so a determined cheater can bend the rules. That is fine for fun, and it is why scores should not decide who gets money.</p>
  </>],
  ['launch', 'Launching a token', <>
    <p>New tokens launch on <A href="https://pump.fun">pump.fun</A>, priced in $PUMP. Open your game in the studio, choose <strong>Token</strong>, fill in a name (up to 32 letters) and a symbol (up to 10), and sign once.</p>
    <ul>
      <li>There are one billion tokens, and all of them go on the market. You get none unless you buy.</li>
      <li>Nobody can make more, freeze them or rename the token, you included.</li>
      <li>You pay Solana’s network costs from your own wallet. Your wallet shows the amount before you sign.</li>
      <li>The picture is the game’s cover, unless the token was given one of its own.</li>
      <li>A game has one token at a time, and a launch cannot be undone.</li>
      <li>pump.fun shows an address that belongs to your game as the coin’s creator, not your own wallet. This keeps each game’s fees apart. Your share still goes to the wallet you launched with.</li>
    </ul>
  </>],
  ['market', 'Price, buying and selling', <>
    <p>A new token trades on a <em>bonding curve</em>: a formula that raises the price as people buy and lowers it as they sell. Once enough $PUMP has come in, pump.fun moves the token to its open market, where it keeps trading.</p>
    <p>pump.fun sets where a token starts and when it moves. In December 2026 that was about $3,000 for all the tokens together at the start, and about $45,000 at the move. Both follow the price of $PUMP, so the dollar amounts change.</p>
    <p>You can trade on the game’s own page. You pay in $PUMP when you buy and receive $PUMP when you sell. Before you sign you see what you will get and the least you will accept, 2% below that. If the price moves further, the trade does not go through.</p>
    <p>The tokens are ordinary Solana tokens in your own wallet. You can also trade them anywhere else that lists them.</p>
  </>],
  ['fees', 'Where the fees go', <>
    <p>Each trade pays a creator fee of 1%. That is the most pump.fun allows, and it is fixed at launch for good.</p>
    <div className="sitewide-docs-table" role="region" aria-label="Creator fee breakdown" tabIndex={0}>
    <table>
      <thead><tr><th>Goes to</th><th>Share of a trade</th><th>Paid in</th></tr></thead>
      <tbody>
        <tr><td>The game’s creator</td><td>0.30%</td><td>$PUMP</td></tr>
        <tr><td>The game’s genie</td><td>0.25%</td><td>USDC</td></tr>
        <tr><td>The game’s reward pot, for its players</td><td>0.25%</td><td>USDC</td></tr>
        <tr><td>BUIDL</td><td>0.20%</td><td>$PUMP</td></tr>
      </tbody>
    </table>
    </div>
    <p><strong>pump.fun takes its own fee on top.</strong> In December 2026 that was 0.95% while a token is on the curve, so about 1.95% in all. pump.fun can change its own part.</p>
    <p>For example, a trade of 100,000 $PUMP pays 1,000 $PUMP in creator fees: 300 to the creator, 200 to BUIDL, and 500 sold for USDC. Half of that USDC goes to the genie and half to the reward pot.</p>
    <h3>How they are collected</h3>
    <ol>
      <li>Fees gather on pump.fun under your game’s own address.</li>
      <li>The site checks every few minutes and collects once at least $1 is waiting. You can also press <strong>Collect now</strong>.</li>
      <li>One transaction sells the half that becomes USDC and pays everybody. Either all of it happens or none of it does.</li>
      <li>The Token panel shows what is waiting and what has been paid.</li>
    </ol>
    <p>Fees come only from trades that really happened. Nothing is promised or spent ahead of them.</p>
  </>],
  ['old', 'Tokens launched before pump.fun', <>
    <p>Tokens launched earlier run on Meteora, trade in USDC, and keep the terms they were launched with. Each trade pays 2.5%: 1% to the game’s genie, 0.5% to its reward pot, 0.25% to the creator, 0.25% to BUIDL and 0.5% to Meteora.</p>
    <p>If a game replaces its token, the old one still exists and can still be traded elsewhere. Its fees are still collected and shared out in the same way.</p>
  </>],
  ['rewards', 'Tokens inside a game', <>
    <p>A game can use a token for things to buy, things to craft, and doors that open only for holders. An item is handed over only after the payment for it has landed.</p>
    <p><strong>On the real network this is not switched on yet.</strong> Doors for holders work. Paying inside a game and paying rewards to players do not. Until rewards open, each game’s reward pot simply keeps what it receives.</p>
  </>],
  ['market-packs', 'Marketplace', <>
    <p>In the <Link href="/packs">Marketplace</Link> people share models, sounds and features as packs. The maker picks the licence (CC0, CC BY or CC BY-NC) and can ask for up to 30% of what a game using it earns. All packs in one game together never get more than half. The terms you get a pack under never become worse later.</p>
    <p>These shares are only recorded for now. Nothing is paid out yet.</p>
  </>],
  ['agents', 'Agents and developers', <>
    <p>Other programs and AI agents can build on BUIDL too. Make a key under <Link href="/tools">Outside tools</Link> and tick what it may do. An account can have 10 keys, each with a daily limit you set. There is one file to download that works as a library, a command line tool and an MCP server.</p>
    <p>A key can never launch or trade a token. An agent can only prepare a link, which a person opens, checks and signs.</p>
  </>],
  ['safety', 'Safety and risks', <>
    <ul>
      <li>A token can lose all its value. Only spend what you can afford to lose. Nothing here is financial advice.</li>
      <li>The parts of BUIDL that launch tokens and share out fees have not been reviewed by independent security experts yet.</li>
      <li>BUIDL runs the wallet that collects the fees and pays the shares. You rely on it to do that as described here.</li>
      <li>pump.fun, Meteora and Solana are run by others, and BUIDL cannot undo what happens on them.</li>
      <li>Games run in a closed frame without network access, but anybody can make one. Trust the wallet window, not what a game draws on the screen.</li>
    </ul>
  </>],
  ['questions', 'Questions', <>
    <h3>Do I need a token to make a game?</h3><p>No. Games work the same without one.</p>
    <h3>Do I need $PUMP?</h3><p>Only to buy a token. To launch one you need a little SOL for network costs.</p>
    <h3>Can I change the fee or the name later?</h3><p>No. They are fixed at launch.</p>
    <h3>Why have my fees not arrived?</h3><p>Collection waits until at least $1 is there. The Token panel shows how much is waiting.</p>
    <h3>What if my game is taken down?</h3><p>The token stays on Solana and its holders keep it.</p>
  </>],
];

// Group the existing section anchors without changing their names, order or URLs.
const GROUPS = [
  { label: 'Create & play', sections: ['start', 'account', 'genie', 'genre-mods', 'realistic-graphics', 'large-worlds', 'studio', 'multiplayer'] },
  { label: 'Tokens & rewards', sections: ['launch', 'market', 'fees', 'old', 'rewards'] },
  { label: 'Creator resources', sections: ['market-packs', 'agents'] },
  { label: 'Safety & answers', sections: ['safety', 'questions'] },
] as const;
const wideToc = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 920px)').matches;
const activeSection = () => typeof location !== 'undefined' ? location.hash.slice(1) : '';

export function Docs() {
  const search=useSearch();
  const [hash,setHash]=useState(activeSection);
  useEffect(()=>{
    const sync=()=>setHash(activeSection());
    window.addEventListener('hashchange',sync);window.addEventListener('popstate',sync);sync();
    return()=>{window.removeEventListener('hashchange',sync);window.removeEventListener('popstate',sync);};
  },[search]);
  const reference=new URLSearchParams(search).get('view')==='reference' || PARTS.some(([id])=>id===hash);
  return reference?<DocsReference/>:<Suspense fallback={<main className="home"><p role="status">Loading the learning library…</p></main>}><Academy/></Suspense>;
}
function DocsReference() {
  const [tocOpen, setTocOpen] = useState(wideToc);
  const [active, setActive] = useState(activeSection);
  useEffect(() => {
    document.title = 'Engine reference · Pump Engine';
    const hashChanged = () => setActive(activeSection());
    const media = window.matchMedia('(min-width: 920px)');
    const layoutChanged = (event: MediaQueryListEvent) => setTocOpen(event.matches);
    window.addEventListener('hashchange', hashChanged);
    media.addEventListener('change', layoutChanged);
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    return () => { window.removeEventListener('hashchange', hashChanged); media.removeEventListener('change', layoutChanged); };
  }, []);
  return (
    <main className="docs sitewide-docs">
      <nav className="sitewide-docs-nav" aria-label="On this page">
        <details open={tocOpen} onToggle={event => setTocOpen(event.currentTarget.open)}>
          <summary>On this page <span aria-hidden="true">{tocOpen ? '−' : '+'}</span></summary>
          <div className="sitewide-docs-nav-inner">
            {GROUPS.map(group => (
              <div className="sitewide-docs-nav-group" key={group.label}>
                <p>{group.label}</p>
                <ul>{PARTS.filter(([id]) => (group.sections as readonly string[]).includes(id)).map(([id, title]) => (
                  <li key={id}><a href={`#${id}`} aria-current={active === id ? 'location' : undefined}>{title}</a></li>
                ))}</ul>
              </div>
            ))}
          </div>
        </details>
      </nav>
      <article className="sitewide-docs-article">
        <header className="sitewide-guide-hero">
          <Link className="button" href="/docs">← Learning library</Link>
          <p className="sitewide-guide-kicker"><span aria-hidden="true" /> BUIDL / Documentation</p>
          <h1>How BUIDL works</h1>
          <p className="sitewide-guide-lead">A guide to building worlds, playing together, publishing, outside tools and understanding tokens and safety.</p>
          <p><button type="button" className="primary" onClick={() => { startTour(); navigate('/'); }}>Show me how to make a game</button></p>
          <div className="sitewide-guide-index" aria-hidden="true"><span>01 / Create</span><span>02 / Explore</span><span>03 / Understand</span></div>
        </header>
        {PARTS.map(([id, title, body], index) => (
          <section key={id} id={id} aria-labelledby={`${id}-t`} className={id === 'safety' ? 'sitewide-docs-section sitewide-docs-safety' : 'sitewide-docs-section'}>
            <div className="sitewide-docs-section-heading"><span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span><h2 id={`${id}-t`}>{title}</h2></div>
            <div className="sitewide-docs-section-body">{body}</div>
          </section>
        ))}
      </article>
    </main>
  );
}

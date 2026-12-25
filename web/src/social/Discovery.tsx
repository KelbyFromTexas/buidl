import {useEffect,useState} from 'react';
import {socialRequest} from '../api.ts';
import {Link} from '../router.tsx';
import {art} from '../GameCards.tsx';
import {genres,modes,styles,type Genre,type Mode} from '../../../sdk/discovery.ts';
import type {DiscoveryCard,DiscoveryResponse} from '../../../sdk/social-discovery.ts';
import './discovery.css';

type Sort=DiscoveryResponse['sort'];
type Filters={q:string;genre:Genre|'all';mode:Mode|'all';sort:Sort};
const initial:Filters={q:'',genre:'all',mode:'all',sort:'trending'};
const labels:Record<Sort,string>={trending:'Trending',live:'Playing now',popular:'Most liked',new:'Newest'};
const fmt=(n:number)=>n.toLocaleString();
const playLink=(g:DiscoveryCard)=>g.slug?'/play/'+encodeURIComponent(g.slug):'/p/'+encodeURIComponent(g.id);

function DiscoveryTile({game}: {game:DiscoveryCard}){
  const {title,publicPlayers:players,publicRooms:rooms,recentAccounts}=game;
  const category=[game.genre&&genres[game.genre],...game.modes.map(m=>modes[m]),game.style&&styles[game.style]].filter(Boolean).join(' · ');
  return <article className="discovery-tile">
    <Link className="discovery-cover" href={playLink(game)} aria-label={'Open '+title} style={art(game.id)}>
      {(game.picture||game.cover)&&<img src={'/api/games/'+encodeURIComponent(game.id)+'/cover?v='+encodeURIComponent(game.picture??String(game.cover))} alt="" loading="lazy"/>}
      <span className={'discovery-live-badge'+(players>0?' is-live':'')}><i aria-hidden="true"/>{players>0?fmt(players)+' playing now':'No public players'}</span>
    </Link>
    <div className="discovery-card-body">
      <h3><Link href={playLink(game)}>{title}</Link></h3>
      {game.blurb&&<p>{game.blurb}</p>}
      <small>{category||'Categories not specified'}</small>
      <div className="discovery-card-stat"><span>{fmt(recentAccounts)} recent social {recentAccounts===1?'account':'accounts'}</span><span>{fmt(game.likes)} {game.likes===1?'like':'likes'}</span><span>{fmt(rooms)} occupied public {rooms===1?'room':'rooms'}</span></div>
      <p className="discovery-capacity">{game.access==='invite'?'Private rooms only · start your own room':'Up to '+fmt(game.maxPlayers)+' per room'}</p>
      <Link className="button primary" href={playLink(game)}>{game.access==='invite'?'Play game':players>0?'Join game':'Play game'} <span aria-hidden="true">↗</span></Link>
    </div>
  </article>;
}

export function SocialDiscovery(){
  const [filters,setFilters]=useState(initial);
  const [offset,setOffset]=useState(0),[reload,setReload]=useState(0);
  const [result,setResult]=useState<DiscoveryResponse|null>(null);
  const [error,setError]=useState(''),[loading,setLoading]=useState(true);
  const [loadedKey,setLoadedKey]=useState('');
  const query=new URLSearchParams({q:filters.q,sort:filters.sort,genre:filters.genre,mode:filters.mode,limit:'24',offset:String(offset)}).toString();
  const current=loadedKey===query?result:null;
  useEffect(()=>{document.title='Discover games · Pump Engine';},[]);
  useEffect(()=>{
    let stale=false,timer=0;
    const schedule=()=>{timer=window.setTimeout(()=>{if(!document.hidden)void get();else schedule();},15_000);};
    const get=async()=>{
      setLoading(true);
      try{
        const response=await socialRequest<DiscoveryResponse>('discovery?'+query);
        if(!stale){setResult(response);setLoadedKey(query);setError('');}
      }catch{if(!stale)setError('Discovery is temporarily unavailable. Try again when connected.');}
      finally{if(!stale){setLoading(false);schedule();}}
    };
    const delay=window.setTimeout(()=>void get(),200);
    return ()=>{stale=true;clearTimeout(timer);clearTimeout(delay);};
  },[query,reload]);
  function update(next:Partial<Filters>){setFilters(old=>({...old,...next}));setOffset(0);setError('');}
  const previous=()=>setOffset(o=>Math.max(0,o-24));
  const more=()=>{if(current?.next!==null&&current?.next!==undefined)setOffset(current.next);};
  return <main className="page social-discovery">
    <header className="discovery-hero">
      <div className="discovery-hero-copy">
        <p className="discovery-eyebrow"><span/> THE COMMUNITY ARCADE</p>
        <h1>Discover worlds.<br/>Find your people.</h1>
        <p>Jump into publicly available games, see where players are gathering, and find your next adventure together.</p>
        <Link className="button" href="/create">Build your own world <span aria-hidden="true">↗</span></Link>
      </div>
      <aside className="discovery-hero-side">
        <p className="discovery-eyebrow">HONEST SIGNALS</p>
        <h2>Real public rooms.</h2>
        <p>Only connected players in public rooms on the current published version. Unlisted games, private rooms, spectators and reconnect reservations are not counted.</p>
        <small>Counts refresh about every 15 seconds while this page is visible. Recent social activity counts distinct accounts that interacted publicly over the last 24 hours.</small>
      </aside>
    </header>
    <section className="discovery-library" aria-label="Discover public games">
      <div className="discovery-section-head"><div><p className="discovery-eyebrow">PLAY TOGETHER</p><h2>Explore games</h2></div><button type="button" onClick={()=>setReload(n=>n+1)}>Refresh counts</button></div>
      <div className="discovery-tabs" aria-label="Browse games by">
        {(Object.keys(labels) as Sort[]).map(sort=><button type="button" key={sort} aria-pressed={filters.sort===sort} onClick={()=>update({sort})}>{labels[sort]}</button>)}
      </div>
      <div className="discovery-filters">
        <label>Search games<input aria-label="Search public games" type="search" placeholder="Try racing, exploration…" value={filters.q} maxLength={100} onChange={e=>update({q:e.target.value})}/></label>
        <label>Genre<select aria-label="Game genre" value={filters.genre} onChange={e=>update({genre:e.target.value as Filters['genre']})}><option value="all">All genres</option>{Object.entries(genres).map(([key,label])=><option value={key} key={key}>{label}</option>)}</select></label>
        <label>Mode<select aria-label="Game mode" value={filters.mode} onChange={e=>update({mode:e.target.value as Filters['mode']})}><option value="all">All modes</option>{Object.entries(modes).map(([key,label])=><option value={key} key={key}>{label}</option>)}</select></label>
        <button type="button" onClick={()=>{setFilters(initial);setOffset(0);}}>Reset filters</button>
      </div>
      <p className="discovery-method">{filters.sort==='trending'?'Trending prioritizes current public players, then recent public social accounts, occupied rooms and lifetime likes.':filters.sort==='live'?'Only games with connected players in public rooms are shown.':filters.sort==='popular'?'Most liked uses the existing lifetime game-like count, not estimated player activity.':'Newest games are sorted by creation date.'}</p>
      {error&&<div role="alert" className="discovery-notice">{error}{current&&' Showing the last available sample.'} <button type="button" onClick={()=>setReload(n=>n+1)}>Retry</button></div>}
      {current&&<p className="discovery-status" role="status">{fmt(current.total)} {current.sort==='live'?'games with public players':'matching games'} {loading?' · Refreshing…':''}</p>}
      {!current&&!error&&<p className="discovery-notice" role="status">Loading public games…</p>}
      {current&&current.games.length>0&&<div className="discovery-grid">{current.games.map(game=><DiscoveryTile key={game.id} game={game}/>)}</div>}
      {current&&!current.games.length&&<div className="discovery-empty"><h3>{current.sort==='live'?'No public players in these games right now.':'No games match these filters.'}</h3><p>{current.sort==='live'?'Browse all public games and start a room, or check back later.':'Try a different genre, mode or search term.'}</p><button type="button" onClick={()=>current.sort==='live'?update({sort:'trending'}):update(initial)}>{current.sort==='live'?'Browse all games':'Clear filters'}</button></div>}
      {current&&(offset>0||current.next!==null)&&<nav className="discovery-pages" aria-label="Discovery results pages"><button type="button" onClick={previous} disabled={offset===0}>Previous</button><span>Page {Math.floor(offset/24)+1}</span><button type="button" onClick={more} disabled={current.next===null}>Next</button></nav>}
    </section>
  </main>;
}

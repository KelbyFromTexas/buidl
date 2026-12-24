import {useEffect} from 'react';
import {GenreModsCatalog} from '../GenreModsCatalog.tsx';
import {Link} from '../router.tsx';
import '../genre-mods.css';

export function Mods(){
  useEffect(()=>{document.title='Mods · Pump Engine';},[]);
  return <main className="home mods-page">
    <header className="mods-page-hero">
      <div>
        <p className="genre-mods-kicker">PUMP ENGINE / MOD LIBRARY</p>
        <h1>Mods<span aria-hidden="true">.</span></h1>
        <p className="mods-lead">Build on working game systems instead of starting from scratch. Select a genre, choose its mechanics, and take your starter into Genie.</p>
        <div className="row wrap mods-hero-actions"><a className="button primary" href="#built-in-mods">Explore built-in mods</a><Link className="button" href="/packs">Browse community packs</Link></div>
      </div>
      <div className="mods-hero-stats" aria-label="Built-in gameplay library">
        <div><strong>240</strong><span>Executable foundations</span></div>
        <div><strong>12</strong><span>Genre starter recipes</span></div>
        <div><strong>0</strong><span>Paid asset services required for built-ins</span></div>
      </div>
    </header>
    <div id="built-in-mods" className="mods-page-content">
      <GenreModsCatalog standalone/>
    </div>
  </main>;
}

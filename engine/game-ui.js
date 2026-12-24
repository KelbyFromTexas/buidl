// Optional, game-owned presentation. The state API works headlessly; nothing mounts
// or consumes input until the author actually asks for a HUD, notice or menu.
const THEMES = ['expedition', 'circuit', 'arena', 'noir'];
const KINDS = ['title','pause','result'];
const clean = (v,n) => (typeof v==='string'||typeof v==='number' ? String(v).slice(0,n) : '').trim();
const pick = (v,list,def) => list.includes(v) ? v : def;

export function createGameUI(world) {
  let theme='expedition', hud=null, menu=null, onPick=null, notice=null, rev=0, serial=0;
  // Bounded primitive observations for the existing gameplay acceptance probe.
  // Expose only painted values: opening a modal hides the passive HUD and notice.
  const fields=new Map();
  const publish=()=>{
    fields.clear();
    const put=(key,text)=>{if(text)fields.set(key,Object.freeze({type:'text',text}));};
    if(menu){ put('ui:menu',menu.title);return; }
    put('ui:objective',hud?.objective);put('ui:section',hud?.section);
    hud?.stats.forEach((s,i)=>put('ui:stat:'+i,s.label+': '+s.value));
    put('ui:notice',notice?.text);
  };
  const changed=()=>{rev++;publish();};
  const api={
    fields,
    get open(){ return !!menu; },
    get revision(){ return rev; },
    read(){ return {theme,hud,menu,notice}; },
    theme(name){ const v=pick(name,THEMES,theme); if(v!==theme){theme=v;rev++;} return theme; },
    hud(value){
      const objective=clean(value?.objective,140), section=clean(value?.section,48);
      const stats=(Array.isArray(value?.stats)?value.stats:[]).slice(0,3).flatMap(s=>{
        const label=clean(s?.label,28), val=clean(s?.value,28);
        if(!label||!val) return [];
        const meter=Number.isFinite(s.value)&&Number.isFinite(s.max)&&s.max>0
          ? Math.min(1,Math.max(0,s.value/s.max)):null;
        return [Object.freeze({label,value:val,meter})];
      });
      const next=objective||section||stats.length ? Object.freeze({objective,section,stats:Object.freeze(stats)}):null;
      // The game may submit this every simulation tick: avoid rebuilding its DOM
      // and resetting transitions or assistive announcements if the text is unchanged.
      if (JSON.stringify(next)!==JSON.stringify(hud)) { hud=next;changed(); }
    },
    menu(value,handler){
      if(value==null) {api.close();return false;}
      const title=clean(value.title,84), ids=new Set(), actions=[];
      for (const raw of (Array.isArray(value.actions)?value.actions:[]).slice(0,4)) {
        const id=clean(raw?.id,36),label=clean(raw?.label,48);
        if(!id||!label||ids.has(id))continue;
        ids.add(id);actions.push(Object.freeze({id,label,hint:clean(raw.hint,72)}));
      }
      // An unselectable full-screen overlay traps a player. Reject it instead.
      if (!title||!actions.length) return false;
      menu=Object.freeze({serial:++serial,kind:pick(value.kind,KINDS,'title'),
        eyebrow:clean(value.eyebrow,48),title,description:clean(value.description,220),
        actions:Object.freeze(actions)});
      onPick=typeof handler==='function'?handler:null;
      world.input?.releaseAll?.(); changed(); return true;
    },
    select(id){
      if(!menu?.actions.some(a=>a.id===id)) return false;
      const cb=onPick; api.close(); cb?.(id); return true;
    },
    close(){ if(!menu)return; menu=null;onPick=null;changed(); },
    notice(text, seconds=2.8){
      const message=clean(text,140);
      if(!message){ if(notice){notice=null;changed();} return; }
      notice=Object.freeze({serial:++serial,text:message,until:(world.time||0)+
        Math.max(.5,Math.min(8,Number.isFinite(seconds)?seconds:2.8))});changed();
    },
    expire(){if(notice && world.time>=notice.until){notice=null;changed();}},
    clear(){hud=null;menu=null;notice=null;onPick=null;changed();},
  };
  return api;
}

const CSS = `
.pe-game-ui{--pe-accent:#e7cd8b;--pe-ink:#0f2926;--pe-paper:#fbf8ef;--pe-secondary:#d1ddd7;--pe-title:Georgia,'Times New Roman',serif;--pe-radius:2px;--pe-stroke:solid;position:fixed;inset:0;z-index:6;isolation:isolate;pointer-events:none;color:var(--pe-paper);font:550 clamp(14px,2.3vmin,18px)/1.35 system-ui,sans-serif;text-shadow:none;letter-spacing:normal}
.pe-game-ui[data-theme=circuit]{--pe-accent:#87f5f1;--pe-ink:#10232f;--pe-paper:#ecfeff;--pe-secondary:#b8d4df;--pe-title:ui-monospace,monospace;--pe-radius:0px}
.pe-game-ui[data-theme=arena]{--pe-accent:#ffb49a;--pe-ink:#341b25;--pe-paper:#fff5ee;--pe-secondary:#e4c5c4;--pe-title:Impact,'Arial Narrow',system-ui,sans-serif}
.pe-game-ui[data-theme=noir]{--pe-accent:#f5ca83;--pe-ink:#24202a;--pe-paper:#fff7e7;--pe-secondary:#d3c4c7;--pe-title:Georgia,'Times New Roman',serif;--pe-stroke:dotted}
.pe-game-ui *{box-sizing:border-box}
.pe-game-ui .pe-overline{display:flex;align-items:center;gap:.65em;color:var(--pe-accent);font:750 11px/1.35 system-ui,sans-serif;letter-spacing:.15em;text-transform:uppercase;overflow-wrap:anywhere}
.pe-overline::before{content:'';width:1.55em;height:2px;flex:none;background:currentColor}
.pe-readout{position:absolute;top:max(12px,env(safe-area-inset-top));left:max(12px,env(safe-area-inset-left));max-width:min(58vw,380px);min-width:min(145px,48vw);overflow-wrap:anywhere;border-inline-start:3px solid var(--pe-accent);padding:.64em .95em;background:var(--pe-ink);border-radius:var(--pe-radius)}
.pe-objective{font:650 1.02em/1.25 var(--pe-title);margin-top:.22em}
.pe-stats{display:flex;gap:.62em;flex-wrap:wrap;margin-top:.46em}.pe-stat{display:grid;gap:2px;min-width:3.3em}.pe-label{font:650 10px/1.2 system-ui,sans-serif;color:var(--pe-secondary);text-transform:uppercase;letter-spacing:.06em}.pe-number{font:700 1.05em/1.1 ui-monospace,monospace;font-variant-numeric:tabular-nums}.pe-track{display:block;height:3px;background:#ffffff40}.pe-fill{display:block;height:100%;background:var(--pe-accent)}
.pe-scrim{position:absolute;inset:0;display:grid;align-items:center;justify-items:start;padding:max(14px,env(safe-area-inset-top)) max(14px,5vw) max(14px,env(safe-area-inset-bottom));background:linear-gradient(90deg,#071416db,#10172355 64%,#0d142f0d);pointer-events:auto;overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y}
.pe-panel{width:min(100%,31em);padding:clamp(1em,3.4vmin,2.2em);margin-block:auto;background:var(--pe-ink);border-block:1px var(--pe-stroke) var(--pe-accent);border-radius:var(--pe-radius);animation:pe-reveal .23s ease-out both;overflow-wrap:anywhere}
.pe-title{color:var(--pe-paper);font:650 clamp(27px,6.7vmin,66px)/1.01 var(--pe-title);letter-spacing:-.035em;margin:.29em 0 .17em}
.pe-game-ui[data-theme=circuit] .pe-title{font-weight:750;letter-spacing:-.07em}
.pe-game-ui[data-theme=arena] .pe-title{text-transform:uppercase;font-style:italic;line-height:.97}
.pe-game-ui[data-theme=noir] .pe-title{font-style:italic}
.pe-copy{font-weight:450;font-size:.93em;color:var(--pe-secondary);max-width:42ch}.pe-actions{display:grid;gap:5px;margin-top:1.2em}
.pe-actions button{display:grid;grid-template-columns:2.1em 1fr;column-gap:5px;align-items:center;min-height:44px;text-align:start;border:1px solid #ffffff54;border-radius:var(--pe-radius);padding:.43em .68em;background:#ffffff08;color:var(--pe-paper);font:650 1em/1.2 system-ui,sans-serif;cursor:pointer;touch-action:manipulation;overflow-wrap:anywhere}
.pe-actions button:first-child{background:var(--pe-accent);border-color:var(--pe-accent);color:var(--pe-ink)}.pe-actions button:focus-visible{outline:3px solid var(--pe-paper);outline-offset:2px}.pe-actions button:hover{border-color:var(--pe-paper)}
.pe-index{font:700 10px/1.3 ui-monospace,monospace;letter-spacing:.1em;border-inline-end:1px solid currentColor;align-self:stretch;display:grid;align-items:center;margin-inline-end:.4em}
.pe-hint{display:block;font-size:.76em;font-weight:500;margin-top:.2em}
.pe-notice{position:absolute;top:max(16px,env(safe-area-inset-top));right:max(12px,env(safe-area-inset-right));max-width:min(34vw,25em);border-block-end:2px solid var(--pe-accent);padding:.52em .8em;background:var(--pe-ink);overflow-wrap:anywhere;animation:pe-reveal .16s ease-out both}
.pe-game-ui[data-theme=circuit] .pe-panel{border-inline-start:5px solid var(--pe-accent)}
.pe-game-ui[data-theme=arena] .pe-panel{border-block-start:5px solid var(--pe-accent)}
.pe-game-ui[data-theme=noir] .pe-actions button{border-inline:0}
.editing .pe-game-ui{display:none!important}
body:has(.pe-scrim:not([hidden])) :is(#crosshair,#prompt,#touch,#markers,#genie,#toasts,#hud){visibility:hidden}
@media(max-width:550px){.pe-readout{padding:.42em .66em}.pe-stats{gap:.5em}.pe-scrim{align-items:end;background:linear-gradient(0deg,#071416cf,transparent)}.pe-panel{margin:0}.pe-actions{margin-top:.75em}}
@media(max-height:400px){.pe-panel{padding:.75em 1.2em;margin-block:auto}.pe-title{font-size:1.7em}.pe-actions{grid-template-columns:repeat(2,minmax(0,1fr));margin-top:.65em}}
@keyframes pe-reveal{from{opacity:0;transform:translateY(5px)}}
@media(prefers-reduced-motion:reduce){.pe-game-ui,.pe-game-ui *{animation:none!important;transition:none!important}}
@media(forced-colors:active){.pe-panel,.pe-readout,.pe-notice,.pe-actions button{border:1px solid CanvasText}.pe-actions button:focus-visible{outline:3px solid Highlight}}
`;

const DEFAULT_LABEL={title:'Opening',pause:'Intermission',result:'After action'};

// Use fresh edges, not held buttons or a drift-prone stick. After confirming, hold
// the gameplay pad neutral until the selection is released (no double jump).
export function createMenuPad() {
  let held=0, armed=false, swallow=false;
  return (pad, open, move, confirm) => {
    if(!open&&!swallow){armed=false;return false;}
    const down=(i)=>Boolean(pad?.buttons?.[i]?.pressed);
    const bits=(down(12)||down(14)?1:0)|(down(13)||down(15)?2:0)|(down(0)||down(9)?4:0);
    if(!open){armed=false;held=bits;if(!bits)swallow=false;return swallow;}
    if(!armed){held=bits;armed=true;return true;}
    const edge=bits&~held;held=bits;
    if(edge&4){swallow=true;confirm();}
    else if(edge&1)move(-1);
    else if(edge&2)move(1);
    return true;
  };
}

// The runtime owns state; the client owns local focus, buttons, and mounting.
// Rendering a passive HUD never takes focus, and staging frames never take input.
export function createGameUIView(model, {release, enabled, report, doc=document}){
  let root,style,panel,hud,notice,serial=0,lastRev=-1,lastActive=false,focusedBefore=null,buttons=[],oldHud,oldNotice;
  const make=(tag,cls,txt)=>{const el=doc.createElement(tag);if(cls)el.className=cls;if(txt!=null)el.textContent=txt;return el;};
  const editing=()=>doc.body.classList.contains('editing');
  const active=()=>enabled()&&!editing();
  const state=()=>model.read();
  const readPad=createMenuPad();
  const selected=()=>Math.max(0,buttons.indexOf(doc.activeElement));
  const focus=(el)=>{try{el?.focus({preventScroll:true});}catch{/* removed frame */}};
  const dismissFocus=()=>{if(root?.contains(doc.activeElement)) focus(focusedBefore?.isConnected?focusedBefore:doc.body);focusedBefore=null;};
  function choose(id){
    if(!active()||!model.open)return;
    try{model.select(id);}catch(e){report?.(e);}finally{view.render();}
  }
  function key(e){
    if(!active()||!model.open||!buttons.length)return;
    // Preserve Studio's reserved keyboard exit and native browser shortcuts.
    if((e.key==='Tab'&&e.shiftKey)||e.metaKey||e.ctrlKey||e.altKey||/^F\d+$/.test(e.key))return;
    e.stopImmediatePropagation();
    const i=selected();
    if(['ArrowDown','ArrowRight','ArrowUp','ArrowLeft','Tab','Home','End'].includes(e.key)){
      e.preventDefault();
      const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:
        (i+(e.key==='ArrowUp'||e.key==='ArrowLeft'?-1:1)+buttons.length)%buttons.length;
      focus(buttons[next]);
    }else if(e.key==='Enter'||e.key===' '){
      e.preventDefault();if(!e.repeat)choose(buttons[i].dataset.id);
    }
  }
  function mount(){
    if(root)return;
    root=make('div','pe-game-ui');style=make('style',null,CSS);
    hud=make('section','pe-readout');hud.setAttribute('aria-label','Game status');hud.hidden=true;
    notice=make('div','pe-notice');notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');notice.hidden=true;
    panel=make('div','pe-scrim');panel.hidden=true;
    root.append(hud,notice,panel);doc.head.append(style);doc.body.append(root);
    doc.defaultView.addEventListener('keydown',key,true);
  }
  function renderHud(s){
    if(oldHud===s)return; oldHud=s;hud.replaceChildren();hud.hidden=!s;
    if(!s)return;
    if(s.section)hud.append(make('span','pe-overline',s.section));
    if(s.objective)hud.append(make('p','pe-objective',s.objective));
    if(s.stats.length){const group=make('div','pe-stats');
      for(const stat of s.stats){const node=make('div','pe-stat');node.append(make('span','pe-label',stat.label),make('span','pe-number',stat.value));
        if(stat.meter!==null){const track=make('span','pe-track'),fill=make('span','pe-fill');track.setAttribute('aria-hidden','true');fill.style.width=(100*stat.meter)+'%';track.append(fill);node.append(track);}
        group.append(node);}hud.append(group);}
  }
  function renderMenu(s,isActive){
    if(!s){if(serial){dismissFocus();panel.replaceChildren();serial=0;buttons=[];}panel.hidden=true;return;}
    if(s.serial!==serial){serial=s.serial;buttons=[];const card=make('section','pe-panel');
      card.setAttribute('role','dialog');card.setAttribute('aria-modal','true');card.setAttribute('aria-label',s.title);
      card.append(make('p','pe-overline',s.eyebrow||DEFAULT_LABEL[s.kind]),make('h1','pe-title',s.title));
      if(s.description)card.append(make('p','pe-copy',s.description));
      const list=make('div','pe-actions');
      s.actions.forEach((a,i)=>{const b=make('button');b.type='button';b.dataset.id=a.id;
        const idx=make('span','pe-index',String(i+1).padStart(2,'0'));idx.setAttribute('aria-hidden','true');
        const body=make('span',null,a.label);if(a.hint)body.append(make('small','pe-hint',a.hint));
        b.append(idx,body);b.addEventListener('click',()=>choose(a.id));list.append(b);buttons.push(b);});
      card.append(list);panel.replaceChildren(card);panel.hidden=false;
      if(isActive){release?.();if(doc.hasFocus()){if(!focusedBefore)focusedBefore=doc.activeElement;focus(buttons[0]);}}
    }else if(isActive&&!lastActive){release?.();if(doc.hasFocus()){focusedBefore=doc.activeElement;focus(buttons[0]);}}
    panel.inert=!isActive;
  }
  const view={
    readPad(pad){
      return readPad(pad,model.open,
        n=>{if(active()&&doc.hasFocus()&&buttons.length)focus(buttons[(selected()+n+buttons.length)%buttons.length]);},
        ()=>{if(active()&&doc.hasFocus()&&buttons.length)choose(buttons[selected()].dataset.id);});
    },
    render(){
      if(!root&&!model.revision)return;
      model.expire();const isActive=active();if(lastRev===model.revision&&isActive===lastActive)return;
      lastRev=model.revision;const s=state();
      if(!root&&!s.menu&&!s.hud&&!s.notice){lastActive=isActive;return;}
      mount();root.dataset.theme=s.theme;renderHud(s.hud);hud.hidden=!s.hud||!!s.menu;
      if(oldNotice!==s.notice){oldNotice=s.notice;notice.textContent=s.notice?.text||'';}
      notice.hidden=!s.notice||!!s.menu;renderMenu(s.menu,isActive);lastActive=isActive;
    },
    dispose(){ if(!root)return;dismissFocus();doc.defaultView.removeEventListener('keydown',key,true);root.remove();style.remove();root=null;buttons=[];model.clear(); }
  };
  return view;
}

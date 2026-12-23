import { useEffect, useState } from 'react';
import { auth } from './auth.ts';
import { markOpened, readOnboarding, writeOnboarding, type Onboarding } from './creator-state.ts';

export function CreatorOnboarding({ gameId, previewReady, draft, initialDraft = 1, onEdit, onTest, tested, locked = false }: { gameId: string; previewReady: boolean; draft: number; initialDraft?: number; onEdit(): void; onTest(): void; tested: boolean; locked?: boolean }) {
  const {user} = auth.use();
  const owner = user?.id;
  const [state,setState] = useState<Onboarding>(()=>owner ? readOnboarding(owner,gameId,initialDraft) : {started:false,dismissed:false,edited:false,tested:false,played:false,initialDraft});
  useEffect(()=>{if(owner) markOpened(owner,gameId);},[owner,gameId]);
  useEffect(()=>{
    setState(s=>{
      const next = {...s, played:s.played||previewReady, edited:s.edited||draft>s.initialDraft, tested:s.tested||tested};
      return next.played===s.played&&next.edited===s.edited&&next.tested===s.tested?s:next;
    });
  },[previewReady,draft,tested]);
  useEffect(()=>{if(owner)writeOnboarding(owner,gameId,state);},[owner,gameId,state]);
  const completed = Number(state.played)+Number(state.edited)+Number(state.tested);
  const expanded = state.started && !state.dismissed && completed<3;
  return <section className="creator-onboarding" aria-label="Studio quick start">
    <div className="onboarding-heading"><span><b>{completed===3?'Quick start complete':'Studio quick start'}</b> <small>{completed}/3 complete</small></span>{expanded?<button className="quiet" onClick={()=>setState(s=>({...s,dismissed:true}))}>Hide guide</button>: completed<3?<button className="quiet" onClick={()=>setState(s=>({...s,started:true,dismissed:false}))}>{state.started?'Reopen guide':'Show guide'}</button>:<button className="quiet" onClick={()=>setState({started:true,dismissed:false,edited:false,played:previewReady,tested:false,initialDraft:draft})}>Restart guide</button>}</div>
    {expanded && <ol className="onboarding-steps">
      <li><strong>{state.played?'✓ ':''}1. Open the playable preview</strong><small>{previewReady?'Preview is ready. Try moving in the world.':'Wait until Studio loads the current revision.'}</small></li>
      <li><strong>{state.edited?'✓ ':''}2. Save one change</strong><small>Move an object or build a change, then save.</small><button disabled={!previewReady||locked} onClick={onEdit}>Open world editor</button></li>
      <li><strong>{state.tested?'✓ ':''}3. Run a playtest</strong><small>Review test results before sharing. Nothing is published automatically.</small><button disabled={!previewReady||locked} onClick={onTest}>Run bot playtest</button></li>
    </ol>}
  </section>;
}

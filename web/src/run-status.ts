import type { Run } from './runs.ts';
import type { RunReceipt } from '../../genie/run-contract.ts';

/** The creator-facing speech bubble is progress, not the internal test transcript.
 * Exact diagnostics remain available in the work log, including terminal errors. */
export const TEST_REFINING = 'Refining the update against playtest results…';
export const TEST_PASSED = 'Playtest complete. Checking the update…';

export function friendlyRunStatus(status: string): string {
  if (/^Gameplay:/.test(status) || /^Visual QA:/.test(status)) {
    // Detailed counts and pixel evidence belong in the work log, not speech.
    return /\b[1-9]\d* failed\b|Visual QA: (?:blank|unverified)\b/i.test(status)
      ? TEST_REFINING : 'Reviewing gameplay and visual quality…';
  }
  if (/trying the game out|validating (?:the )?(?:game|update)|playtesting/i.test(status)) return 'Validating the update in a real game preview…';
  if (/fixing its spell|that one broke|play ?test failed|trying again|refining the candidate/i.test(status)) return TEST_REFINING;
  if (/writing|changing the game|the genie is working|the genie is thinking/i.test(status)) return 'Building your update…';
  return status || 'Building your update…';
}

export function recordedProgress(receipt: RunReceipt): string {
  if(receipt.status==='applying')return 'Applying the validated update…';
  const event=receipt.events.findLast(e=>e.event.type==='status'||e.event.type==='test')?.event;
  if(event?.type==='status')return friendlyRunStatus(event.text);
  if(event?.type==='test')return event.ok?TEST_PASSED:TEST_REFINING;
  return 'Building your update…';
}

export function geniePresentation(run:Run,off=false):{mood:'work'|'happy'|'sad'|'idle';text:string}{
  if(run.running)return{mood:'work',text:friendlyRunStatus(run.status)};
  // Do not show an old wish's last test result as a new wish's completion.
  const from=run.items.findLastIndex(i=>i.kind==='wish');
  const items=run.items.slice(from<0?0:from+1);
  const last=items.findLast(i=>i.kind==='done'||i.kind==='review'||i.kind==='error');
  const receipt=run.requestId?run.receipts?.find(r=>r.id===run.requestId):(!items.length?run.receipts?.[0]:undefined);
  if(receipt){
    const event=receipt.events.findLast(e=>['done','review','error'].includes(e.event.type))?.event;
    if(receipt.status==='done')return{mood:'happy',text:event?.type==='done'?event.summary:receipt.summary||'Update saved.'};
    if(receipt.status==='review')return{mood:'happy',text:'Update validated and ready for your review.'};
    if(['failed','cancelled','interrupted','rejected'].includes(receipt.status)){
      const reason=event?.type==='error'?event.message:receipt.summary;
      return{mood:receipt.status==='failed'||receipt.status==='interrupted'?'sad':'idle',
        text:reason||({failed:'The update could not be validated. Your previous version is unchanged.',cancelled:'Update cancelled.',interrupted:'Update interrupted. Check the work log to retry.',rejected:'Candidate rejected; the previous version remains.'} as Record<string,string>)[receipt.status]!};
    }
  }
  if(last?.kind==='error')return{mood:'sad',text:last.text};
  if(last?.kind==='review')return{mood:'happy',text:'Update validated and ready for your review.'};
  if(last?.kind==='done')return{mood:'happy',text:last.text};
  return{mood:'idle',text:off?'Wishes are unavailable on this server.':'What would you like to build?'};
}

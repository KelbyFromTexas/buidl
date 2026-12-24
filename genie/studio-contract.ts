/** Adaptive studio wire contract; deliberately contains no credentials or provider-internal reasoning. */
export type StudioAutonomy='guided'|'automatic';
export type StudioRoadmapPhase='draft'|'ready'|'running'|'paused'|'budget-wait'|'done'|'failed'|'cancelled'|'interrupted';
export type StudioStagePhase='pending'|'running'|'done'|'failed'|'interrupted';
export type StudioBrief={version:1;vision:string;genre:string;coreLoop:string;controls:string;artDirection:string;scope:string;constraints:string};
export type StudioStageSpec={title:string;goal:string;acceptance:string};
export type StudioStage=StudioStageSpec&{id:string;status:StudioStagePhase;runId?:string;base?:number;version?:number;summary?:string};
export type StudioRoadmap={id:string;gameId:string;ownerId:string;created:number;updated:number;revision:number;goal:string;autonomy:StudioAutonomy;autoResume:boolean;mentor:boolean;brief:StudioBrief;status:StudioRoadmapPhase;stages:StudioStage[];next:number;base:number;reason?:string;budgetDay?:string};
export type StudioRoadmapDraft={goal:string;autonomy:StudioAutonomy;autoResume:boolean;mentor:boolean;brief:StudioBrief;stages:StudioStageSpec[];base:number};
export type StudioRoadmapAction='approve'|'advance'|'pause'|'resume'|'cancel';

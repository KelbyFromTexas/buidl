/** Original curriculum: concrete outcomes, explanations, worked examples and practice. */
export type Level = 'beginner' | 'intermediate' | 'advanced';
export type Lesson = {
  id: string; title: string; level: Level; minutes: number; tags: string[];
  summary: string; objectives: string[];
  sections: {title: string; body: string; example?: string}[];
  practice: {title: string; steps: string[]; doneWhen: string; challenge?: string; wish?: string};
  check: {question: string; options: [string,string,string,string]; answer: 0|1|2|3; explanation: string};
  resources: {title: string; url: string; why: string}[];
  prerequisites?: string[];
  college?: CollegeModule;
};
export type Track = {
  id: string; title: string; description: string; takeaway: string; icon: string;
  lessons: Lesson[];
};

/** One hour of planned study, including applied work and retrieval practice. */
export type CollegeModule = {
  opening: string;
  units: {title:string; minutes:number; body:string; checkpoint:string; answer:string}[];
  caseStudy: {title:string; scenario:string; analysis:string; takeaway:string};
  lab: {title:string; brief:string; steps:{minutes:number; task:string}[]; deliverable:string; rubric:{criterion:string; meets:string}[]; extension:string};
  assessment: {question:string; options:[string,string,string,string]; answer:0|1|2|3; explanation:string}[];
  reflection:string;
};

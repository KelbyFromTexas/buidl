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
};
export type Track = {
  id: string; title: string; description: string; takeaway: string; icon: string;
  lessons: Lesson[];
};

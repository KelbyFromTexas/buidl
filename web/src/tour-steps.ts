// What the tour says, in order, and how it knows that a step is really done. No DOM in here: Tour.tsx looks at the page.

/** What is true on the page right now. */
export type Seen = {
  page: 'create' | 'studio' | 'other';
  game: string;      // the game open in the studio
  asking: boolean;   // the sign-in window is open
  starter: boolean;  // manual open field is chosen
  ready: boolean;    // the draft is running on screen
  draft: number;
  editing: boolean;
  menu: boolean;     // the studio's menu, where its tools are, is open
  release: '' | 'none' | 'running' | 'failed'; // the robot in the release panel; '' when the panel is closed
  published: boolean;
};

export type Step = {
  id: string;
  part: 'start' | 'make' | 'studio';
  title: string;
  say: string | ((s: Seen) => string);
  touch?: string;            // said instead on a touch screen
  at?: string[] | ((s: Seen) => string[]); // data-tour names; the first one on the page gets the arrow
  done?(s: Seen, before: number): boolean; // before: the draft's number when the step began
  next?: string;             // a button for steps the page cannot check
  skip?: string;             // where "Skip" leads
  needsGenie?: boolean;
};

// The tools are in the studio's menu: the arrow shows the dots first, and the button once the menu is open.
const DOTS = 'See the three little dots at the bottom? They hide all the tools. Press them!';
const EDIT = ['edit', 'more'], SHEEP = ['sheep'], CLOSE = ['close'], PUBLISH = ['publish', 'more'], GO = ['go', 'publish', 'more'];

export const STEPS: Step[] = [
  { id: 'create', part: 'start', title: 'Let’s make a game!', say: 'See the shiny Create button? Press it!', at: ['create'], done: (s) => s.page === 'create' },

  { id: 'starter', part: 'make', title: 'Pick this one', say: 'It opens the field without asking Genie or using credits. Press it!', at: ['starter'], done: (s) => s.starter },
  { id: 'world', part: 'make', title: 'Pick a world', say: 'Look at the pictures. Press the one you like best. Then come back and press my button.', at: ['worlds'], next: 'I picked one!' },
  { id: 'name', part: 'make', title: 'Give it a name', say: 'What is your game called? Type it here. Silly names are good!', at: ['name'], next: 'I named it!' },
  { id: 'make', part: 'make', title: 'Ready?', say: 'Press this big button to make your world!', at: ['make'], done: (s) => s.page === 'studio' },

  { id: 'wait', part: 'studio', title: 'Shh… it is waking up', say: 'Your world is opening its eyes. Wait a little bit.', at: ['game'], done: (s) => s.ready },
  { id: 'play', part: 'studio', title: 'This is YOUR world!', say: 'Click on it. Then hold W to walk, and press the space bar to jump. Try it! To get your mouse back, press Esc.', touch: 'Put your left thumb on it and slide to walk. Slide your other thumb to look around. Try it!', at: ['game'], next: 'I walked around!' },
  { id: 'edit', part: 'studio', title: 'Now let’s change it', say: (s) => s.menu ? 'Press Edit world. It is like opening your toy box!' : DOTS, at: EDIT, done: (s) => s.editing, skip: 'wish' },
  { id: 'piece', part: 'studio', title: 'Put in a sheep!', say: (s) => s.editing ? 'Press the word “sheep”. Baa! A sheep jumps into your world.' : s.menu ? 'The toy box is closed. Press Edit world to open it again!' : DOTS, at: (s) => s.editing ? SHEEP : EDIT, done: (s, before) => s.draft > before, skip: 'back' },
  { id: 'back', part: 'studio', title: 'Go and see it', say: 'Your world saved all by itself. Press Close to shut the toy box!', at: CLOSE, done: (s) => !s.editing, skip: 'wish' },
  { id: 'wish', part: 'studio', title: 'Ask Genie for help', say: 'Type what you want here, like “make it night”. Then press Wish and I will build it. You can try now, or later.', at: ['wish'], next: 'Got it!', needsGenie: true },

  { id: 'publish', part: 'studio', title: 'Show it to everyone?', say: (s) => `Do you want other people to play your game? ${s.menu ? 'Press Publish.' : 'Press the three little dots.'} If you want to keep it secret, press Skip.`, at: PUBLISH, done: (s) => !!s.release || s.published, skip: 'end' },
  { id: 'go', part: 'studio', title: 'The big moment!', at: GO,
    say: (s) => s.release === 'running' ? 'A robot is playing your game to see if it works. Beep boop! Wait a little bit.'
      : s.release === 'failed' ? 'Uh-oh, the robot got stuck. That is okay! Press the button to try again, or press Skip.'
      : !s.release ? 'We need the Publish button again. ' + (s.menu ? 'Press it!' : 'It is behind the three little dots.')
      : 'Press this button. A little window asks if you are sure. Press OK, and everyone can play your game!',
    done: (s) => s.published, skip: 'end' },
  { id: 'share', part: 'studio', title: 'Tell your friends!', say: 'This is the magic link to your game. Press the button and send it to a friend. They can play with you!', at: ['share', 'publish', 'more'], next: 'All done!' },
];

export const GUEST = { title: 'Who are you?', say: 'You can type your name here. Then press “Play as guest”. That’s it!', at: ['guest'] };

const place = (id: string) => STEPS.findIndex((s) => s.id === id);
export const stepsFor = (genie: boolean) => STEPS.filter((s) => genie || !s.needsGenie);
/** The step itself, or the one after it when there is no Genie to ask. 'end' has no step. */
export function stepAt(id: string, genie: boolean): Step | undefined {
  return id === 'end' ? undefined : STEPS.slice(Math.max(0, place(id))).find((s) => genie || !s.needsGenie);
}
export const after = (id: string, genie: boolean) => stepAt(STEPS[place(id) + 1]?.id ?? 'end', genie)?.id ?? 'end';

/** Where the page says we are, when that is not where the tour thought. Null: stay. 'lost': on another page than the game. */
export function follow(step: Step, s: Seen, game: string): { step: string; game?: string } | 'lost' | null {
  if (step.part === 'studio') return s.page === 'studio' && s.game === game ? null : 'lost';
  if (s.page === 'studio') return { step: 'wait', game: s.game }; // made one, whichever buttons they used
  if (step.part === 'make' && s.page === 'other') return { step: 'create' };
  return null;
}

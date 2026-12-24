# Optional studio interview and private brief

The creator may use the fast build path without completing an interview. Grill Me is a seven-decision local interview: vision, genre, core gameplay loop, controls, art direction, scope and constraints. It asks the first unanswered question only, offers an opinionated recommendation and several examples, accepts free text, and tailors loop and control examples to the selected genre. No model call is made when asking questions or choosing answers.

The only persisted interview output is the single editable version-1 project brief:

```ts
type StudioBrief = {
  version: 1;
  vision: string;
  genre: string;
  coreLoop: string;
  controls: string;
  artDirection: string;
  scope: string;
  constraints: string;
};
```

All seven descriptive fields may be empty; each accepts up to 400 characters. Control format characters and additional fields are rejected. Newlines and tabs collapse to spaces. Creators may edit any answer directly, or resume the interview at the first empty answer. There is no conversation transcript, arbitrary memory store, hidden inference or mandatory number of generations.

## Storage and authority

The authenticated game owner can read/save their project brief. It is a separate small atomic file inside the private game storage directory, keyed by game and owner in the file envelope, and serialized under the same game lock used for edits/deletion. Ordinary game records, game lists and player room state never include the brief. Remixes do not inherit it; an owner restoring a deleted game restores its own brief along with that game. Unreadable or mismatched brief files raise a generic failure rather than silently dropping the intended context. The owner can replace a malformed brief with a new valid one.

No public route, API key or building invitation should authorize brief access. The model request helper must be called only with the actual authenticated owner, never a collaborator’s claimed identity. Inside an explicitly owner-authorized generation request, nonempty brief fields enter an annotated data-only JSON block. Markup delimiters are escaped and obvious credential-like strings redacted. Do not include passwords or API keys in project preferences. The brief neither authorizes spending nor overrides the current wish or governing restrictions. It is not a substitute for validation, privacy controls or a release gate. Detached approved roadmap stages use their immutable validated snapshot, never a subsequently edited live brief; ownership is checked again.

## Mentor mode

Mentor mode is optional and uses deterministic matching against exact existing Academy lesson IDs. Explicit wish keywords are weighted above background brief preferences, with no more than three recommendations. Each contains an existing lesson title, reason and local lesson route. Suggestions require no external service or AI call. The builder may briefly explain a relevant design tradeoff and verification step as part of an already-requested generation; mentor mode does not start a separate request. Suggestions are not proof that the build satisfies the lesson.

## Tests

```sh
node --test test/studio-interview.test.ts test/studio-brief-store.test.ts
```

These tests verify deterministic progression, bounded input, complete and partial briefs, current-question validation, exact lesson references, prompt redaction and escaping, isolated owner and game scope, atomic concurrent edits, malformed-file handling, private remix behavior, and deletion/restoration. Actual integration through Studio requires the corresponding route and browser checks.

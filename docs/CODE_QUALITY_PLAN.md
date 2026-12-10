# Code quality plan — whole CRM

One phase per request. Every phase keeps screens and flows as they are, runs `npm run check` and a build, and is committed on its own.

| Phase | Area | Status |
|---|---|---|
| 1 | Safety net: strict types everywhere, tests and server routes type-checked, zero lint warnings, one `npm run check` | ✅ done (2026-12-10) |
| 2 | Core logic (`src/lib`, `src/store`): AI pipeline, voice commands, local data store, validation; error handling and edge cases | ✅ done (2026-12-10) |
| 3 | CRM screens (`src/pages`, `src/components`): state handling, effects, forms, accessibility, very large components split up | |
| 4 | Outreach app (`src/outreach`): store sync, offline/retry, conflicts, large pages split up | |
| 5 | Backend (`supabase/functions`, migrations, `api/`): Deno type check, input validation, retries, idempotency, logging | |
| 6 | Tests: coverage of the riskiest flows, browser end-to-end smoke tests in CI | |

## Phase 1 — what changed

**Stricter TypeScript** (`tsconfig.app.json`)
- `noUncheckedIndexedAccess`: reading `list[i]` or `match[1]` now counts as "maybe missing", so code must handle it. That is the most common source of "cannot read properties of undefined" crashes. 95 places were fixed, most with safe defaults. None changed behaviour for valid data.
- `noImplicitReturns` and `noImplicitOverride` are on too.
- **Test files are now type-checked.** Before, they were excluded. This found a test fixture missing a required field (`trackClicks`).
- **Server routes (`api/`) are type-checked** through the new `tsconfig.api.json`. `tsconfig.node.json` now uses `strict`.

**Potential bugs fixed**
- *Voice recording auto-stop.* It could fire twice while the recorder was still saving, which lost the recording. It now runs once per recording, and `stop()` does nothing if the recorder has already stopped. Before, `stop()` threw an error in that case.
- *Route planner.* A missing distance used to count as 0 km, which looked like a perfect shortcut. It now counts as unreachable.
- *Date picker.* An empty or partial date no longer produces an invalid date silently.
- *AI translation.* A missing item in the AI's answer keeps the original text instead of writing `undefined` into the translation memory.
- *Lead timeline.* It no longer crashes if a message log comes back without its message.
- *Email links and unsubscribe tokens.* Parsing is safe for malformed input (covered by new tests).
- *`api/verify.ts`.* Malformed cookies and an empty `X-Forwarded-For` header are handled.
- *Bottom-sheet swipe speed* now uses the pointer event's own timestamp.

**Code structure**
- Helpers that are not components moved out of component files, which keeps hot reload reliable during development:
  - `components/uiHooks.ts`: `useClosing`, `toast`, `useDebounced`, `useSearchQuery`, `isPhone`;
  - `lib/knowledge.ts`;
  - `lib/chatEvents.ts`.
- Lint: zero warnings. Added rules for React hook dependencies, `no-var`, `prefer-const`, `no-explicit-any` and type-only imports. Warnings now fail `npm run lint`.

**Tooling**
- `npm run typecheck`.
- `npm run check`: secret scan, type check, lint and tests. The GitHub CI runs the same steps, then the build and a dependency audit (0 vulnerabilities).
- New tests:
  - the `/api/ai` server route (sign-in, other sites, model and limits, key never returned, voice, rate limit), in `tests/api/` because files in `api/` become public endpoints;
  - route planner, token parsing and campaign-planning edge cases.
- Tests: 147 before, 159 after.

**Follow-up fix:** the Phase 1 commit failed its GitHub check and its Vercel deploy. The fake key in the new route test looked like a real key to the secret scanner. The key is now built at runtime, and the pre-commit secret check is switched on in this working copy (`git config core.hooksPath .githooks`). The live site kept running the previous version in the meantime.

**Note:** shared outreach code in `supabase/functions/_shared` was only made type-safe; behaviour is the same. The live edge functions keep running the previous, equivalent code until their next deploy.

## Phase 2 — what changed

**Potential data loss fixed (local data store, `store/db.ts`)**
- Data too big for the browser's localStorage (e.g. with photos) is kept only in IndexedDB. If a phone needed more than 1.5 s to open IndexedDB, the app started on demo data and immediately wrote that demo data over the real copy.
  - The app now waits up to 10 s when it knows the data is only in IndexedDB.
  - If the copy arrives even later, it is taken over.
  - Nothing is written to IndexedDB unless it was read successfully.
- A damaged local copy now falls back to the IndexedDB copy instead of to demo data.
- Proven with new tests that simulate slow, failing and damaged storage. The old code fails 3 of them.

**Crashes and wrong results fixed**
- **Settings:** a damaged settings entry (`null`, a list, broken JSON) crashed the app on start (blank page). It is now ignored.
- **Translation memory:** a user text such as `constructor`, `toString` or `__proto__` was looked up as a built-in JavaScript property, which corrupted translations. Damaged memory crashed. Both are fixed.
- **Voice "add note":** it crashed when the person had been deleted in the meantime.
- **AI answers:** valid JSON that is not an object (`null`, a list) is now reported as "unclear answer" instead of "offline".
- **AI through the server:** when the sign-in has expired (401) or the server has no key (503), the device key is used if there is one. Before, the user saw a misleading "wrong API key" message.
- **Dates:** a damaged date is shown as typed instead of "Invalid Date".
- **Photos:** compression no longer crashes on devices without canvas support, and always frees the decoded image.

**AI requests stay within limits** (`lib/promptBudget.ts`)
- The CRM data sent with each question or voice command was unlimited, so a growing CRM would eventually exceed the model's or the server's limits.
- Each section now has a budget of about 8k tokens. The companies and people the question names are always included, and the model is told when a list is partial.
- Open tasks are listed first for voice commands, because those are the ones a command changes.

**Tests:** 159 before, 168 after (storage start-up, settings, size budget, translation memory, dates).

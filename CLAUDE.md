# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev        # Start development server (http://localhost:3000)
npm run build      # Production build
npm run lint       # Run ESLint
npx prisma studio  # Open Prisma DB GUI
npx prisma migrate dev --name <name>  # Create and apply a new migration
npx prisma db push # Push schema changes without a migration (dev only)
```

There is no test suite configured.

## Environment Variables

```
DATABASE_URL="file:./prisma/lineup.db"   # SQLite via LibSQL adapter
ANTHROPIC_API_KEY="sk-ant-..."           # Required for AI planning endpoint
NEXT_PUBLIC_BASE_URL="http://localhost:3000"  # Used for internal API calls
MOCK_AI=1                                # Skip Anthropic calls, use mock data
SONGS_SHEET_URL="https://docs.google.com/spreadsheets/d/…/edit?gid=…"  # optional: apply-week fills song slots from this playlist sheet
```

## Architecture

This is a **Next.js 14 App Router** application for weekly educational content scheduling. It is Hebrew-first (RTL layout, Heebo font, Hebrew labels).

### Database

SQLite via **Prisma with LibSQL adapter** (`prisma/lineup.db`). The central data model:

- **Lineup** → weekly schedule container (keyed by `weekStart` date)
- **LineupDay** → one of 7 days in a lineup
- **LineupSlot** → individual content slot in a day (has a `slotType` enum with 25+ variants)
- **Lesson** → content unit from the KabbalaMedia library (video/article)
- **Series** → ordered collection of lessons; **SeriesProgress** tracks per-day position
- **LineupComponent** → reusable slot templates (narrators, transitions, etc.)
- **LineupRuleSet** / **WeekTemplate** → AI planning constraints and day structure templates

### API Routes (`src/app/api/`)

All routes are Next.js Route Handlers. Key groups:
- `/lineup`, `/lineup/[weekStart]` — CRUD for weekly lineups
- `/days/[id]`, `/slots`, `/slots/[id]`, `/slots/reorder` — slot management; reorder does a batch position update for drag-and-drop
- `/lessons`, `/lessons/[id]` — lesson library with pagination, full-text search, bulk operations
- `/series`, `/series/[id]`, `/series/from-collection` — series management; `from-collection` bulk-imports from KabbalaMedia
- `/components`, `/components/[id]` — component template CRUD
- `/lineup-rules`, `/week-templates` — AI rule sets and day templates
- `/km/unit`, `/km/sources`, `/km/source-wordcount` — proxy to KabbalaMedia external API (`src/lib/km-client.ts`)
- `/messages`, `/messages/slide`, `/messages/day` — closing messages and their slides
- `/ai/plan-week` — calls Claude API with tool-calling to generate a weekly schedule

### Shared Utilities (`src/lib/`)

- `prisma.ts` — singleton Prisma client
- `km-client.ts` — KabbalaMedia API client (fetch units, search sources, docx→HTML conversion)
- `slot-includes.ts` — shared Prisma `include`/`select` shapes for slots+lessons; always use these for consistency
- `time.ts` — duration formatting and reading-time calculation from word count
- `timecodes.ts` — timecode parsing/formatting for lesson segments
- `dates.ts` — week/date utilities (`toWeekStart`, `weekStartParam`, etc.)

### Types (`src/types/index.ts`)

Central type definitions and constants shared between client and server:
- `SlotType` enum (25 variants), `SLOT_TYPE_LABELS` (Hebrew), `SLOT_TYPE_COLORS`, `SLOT_TYPE_GROUPS`
- Composite types: `SlotWithLesson`, `DayWithSlots`, `LineupWithDays` — these mirror the Prisma include shapes in `slot-includes.ts`
- `ApprovalStatus`, `ComponentCategory`, `TransitionType`

### Weekly review (`/review/[weekStart]`)

One-table week view for checking lessons. Three independent review kinds stored in `ReviewMark` (`src/lib/review.ts`): `content` (top rows, one per part: approved/rejected, note only when rejected), `censorship` (every part: approved/progress/edited), `technical` (part 1: checked + note). Marking needs Keycloak realm role `lineup_reviewer` or `lineup_admin` (`useAuth().canReview`); the API can't verify roles (shared `x-api-token`), so this is UI-enforced. `syncDayReview(dayId)` diffs a day's lesson content against `DayFingerprint`, records `LineupChange` rows (orange labels), resets the content approval and deletes the censorship/technical marks of the changed part(s) only (only lesson-bearing slots count as a change); it is called from the slot write routes and on every week load.

Censorship and technical checks are also remembered per recording and checked time range (`RecordingCheck`, `src/lib/recording-check.ts`), so the same recording on another day shows as already checked; content approval stays per day.

A replacement that resets approvals on a day that had marks (and has not aired yet) is mailed to the approvers (`src/lib/review-mail.ts`, queued in `ReviewMail`, timer started by `src/instrumentation.ts`). On only when `review-mail-to.txt` (app root, one bare address per line, git-ignored) has addresses and `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `MAIL_FROM` are set.

### Closing messages and slides (`/messages`)

Messages for the narrator, each with an optional uploaded slide, chosen weekdays and a date range (`LineupMessage`). Each is shown in the lessons chosen for it (morning, noon, evening; the recorded Zohar lesson is left out; the day's lessons come from events.kli.one, `src/lib/lesson-calendar.ts`). They are matched by date and lesson when a session's day view is shown (`src/lib/message-rules.ts`, `src/lib/messages.ts`) and never copied into slots, so an edit shows up on days that are already built. They replace the content of the first "הודעות לסיום" slot; its Google links are not shown in the day view, even on a day with no messages. `/slides/today` is a fixed address with the next morning lesson's slides, full screen.

Editing needs Keycloak realm role `lineup_messages` or `lineup_admin`. Unlike the other routes, the write routes here verify the person's Keycloak token on the server (`src/lib/server-auth.ts`). Pictures are saved outside the app, in `../lineup-slides` or `LINEUP_SLIDES_DIR`; include that folder in backups.

### Frontend Component Layout

- `src/components/ui/` — primitive UI components (shadcn-style)
- `src/components/lineup/` — main scheduling UI: `DayEditor`, `SlotCard`, `SlotEditor`, `ComponentPalette`, `LessonPicker`, `SeriesLessonPalette`
- `src/components/library/` — lesson library: `LessonForm`, `LessonTable`, `StatusBadge`
- `src/components/series/` — `SeriesManager`
- `src/components/components/` — `ComponentForm`, `ComponentTable`
- `src/components/layout/` — `AppNav`

Drag-and-drop in the day editor uses `@dnd-kit`.

### AI Planning (`/api/ai/plan-week`)

Uses Anthropic Claude with tool-calling. The AI receives the current lineup state, rule sets, and available lessons/components, then calls tools to add/move/remove slots. `MOCK_AI=1` env var bypasses the API for local dev.

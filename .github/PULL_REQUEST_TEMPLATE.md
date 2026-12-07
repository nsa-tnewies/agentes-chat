<!-- Title follows Conventional Commits: feat|fix|docs|chore|refactor(scope): summary -->
<!-- PRs go to team/main (or feat/voice for voice work); a person approves every merge. -->

## What and why

<!-- What does this change, and what problem does it solve? Link the issue: closes #NNN -->

## Which app does it touch

<!-- Server / web / desktop / phone / CI - see TEAM.md, "Which app gets a change" -->

## How you tested it

<!-- bun run lint, bun run typecheck, and the tests you touched (bun run ci:local runs everything) -->

## UI

<!-- Delete this section when no screen changed. Rules: AGENTS.md in packages/ui, apps/web, apps/mobile, apps/desktop.
Add these where they apply, each on a line of its own, starting the line:
- A line starting with the word Pictures and a colon, then the stories whose pictures you mean to change (globs over
  their titles, such as Kit/Actions/Button or Web/Settings/*), or the word none.
- `Phone: <why>` when the phone twin needs no change (`Web: <why>` for a phone-only change). Otherwise change both. -->

Screens and states changed:

## Checklist

- [ ] Branched from `team/main` (or `feat/voice` for voice work)
- [ ] Linked to an issue or discussion (for non-trivial changes)
- [ ] Tests added or updated where behavior changed
- [ ] No own database migrations (upstream renumbers them; `migration-ok` is a team decision)
- [ ] New env vars are in `packages/config/src/schema.ts` and `.env.example` is regenerated (`bun run docs:env`)
- [ ] No API keys, secrets or personal data in code, fixtures or logs
- [ ] lint, typecheck and the touched tests pass locally

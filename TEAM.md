# Team fork of agentes.chat

This is the [nsa-tnewies](https://github.com/nsa-tnewies) team's fork of
[agentes.chat](https://github.com/agentes-chat/agentes-chat) by AGENTESCHAT, LLC: what our own server runs, plus
the changes we build for it. It is not an official agentes.chat build. The code is AGPL-3.0-only
([LICENSE](LICENSE), [NOTICE](NOTICE)), and the name and logo stay theirs ([TRADEMARKS.md](TRADEMARKS.md)), so
our image has a neutral name.

How the code is written follows upstream: [CONTRIBUTING.md](CONTRIBUTING.md) and [CLAUDE.md](CLAUDE.md) (stack,
migrations, env vars, i18n, ADRs). This file covers only how our team works in the fork.

## Branches

| Branch | What it is | Who writes |
| --- | --- | --- |
| `team/main` | The upstream release we run, plus our commits. The default branch | Pull requests only |
| `feat/<topic>` | One change, from `team/main` | People |
| `agentes/<agent>/<topic>` | One change by an agent, from `team/main` (the server lets an agent push only under its own name) | Agents |
| `sync/<tag>` | Adopting an upstream release (`.team/sync`) | Whoever adopts it |
| `upstream/<topic>` | A change offered upstream, from upstream's `main` | A person (see below) |

The fork keeps no copy of upstream's `main`: use the `upstream` remote (`git fetch upstream`). GitHub's "N commits
behind agentes-chat:main" on `team/main` is expected and never reaches 0, because `team/main` follows upstream's
**releases**, not its daily `main`. Since 2026-12-08 (observed; upstream doesn't say so) its releases are the `desktop-v*` tags: each carries the
server too, while `apps/server/package.json` keeps its version (0.1.29), so a version number no longer says which
release a build has. Don't press **Sync fork**; adopt a release with `.team/sync` instead.

## Making a change

1. Branch from `team/main`, write the change and its tests, and run `bun run lint`, `bun run typecheck` and the
   tests you touched (`bun run ci:local` runs everything).
2. Open a pull request into `team/main`. No automated checks run (GitHub refuses Actions on this fork since
   2026-12-04), so run lint, typecheck and the tests you touched yourself before asking for review.
3. **No migrations of our own** unless the team decides to carry one (label `migration-ok`). Upstream renumbers
   its migrations as it merges, so one of ours collides on the next release and makes rolling back to an
   upstream image unsafe. Prefer env vars, existing tables and JSON columns.

Develop on your own machine: `bun install`, `cp .env.example .env`, a Postgres of your own with pgvector
(`docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=dev pgvector/pgvector:0.8.7-pg18`), then `bun run dev`
([CONTRIBUTING.md](CONTRIBUTING.md)). Use your own model keys or the fake provider; never a production database
or key.

## Which app gets a change

| Client | Gets our change? |
| --- | --- |
| Server, API, jobs | Yes, through our image |
| Web app | Yes: the image serves it |
| Desktop app (Mac, Windows) | Yes for the web UI: the official app loads the site from our server. Its native parts stay upstream's |
| Phone apps (iPhone, Android) | Server behaviour only. Native UI changes need our own phone build (own name, icon and bundle ID, Apple Developer account); not planned. The installable web app shows our UI |

## Agents

Agents of our workspace work here through the workspace's GitHub App, installed for this repository only. They
push `agentes/<agent>/*` branches and open pull requests; the rules keep them off `team/main`, and a person approves every
merge. They don't release or deploy: neither is done in this repository (below), and deploys stay with the server's
operator. They never edit `team/main`. They run on an isolated Linux computer (`agentes-runner --system`, each agent its own user), not on
anyone's own Mac.

## Releases and images

We publish no images: the public image and the `team-v*` tags are gone since 2026-12-08, and nothing may be built
on dok. The server's images are built outside this repository, in Google Cloud Build, by the team repository's own
release script, and are deployed by the server's operator. Nothing in this repository releases or builds an image.

## Deploying

The server runs an image built in Google Cloud Build and deployed by the server's operator, who pulls it and
restarts the server. Upstream's `deploy/deploy.sh` does it on a server that runs `docker-compose.yml` from a checkout
of this repository (it migrates, swaps, waits for health and rolls back on failure); its header lists the two
lines `.env` needs and the deploy key it accepts. Agents never deploy.

## Adopting a release

`.team/sync desktop-v0.9.13` (or an older `v0.1.x` tag) merges the upstream tag into a `sync/desktop-v0.9.13` branch, opens the pull request and disables
any upstream workflow that came with it. Read the release's notes and new migrations before approving. We adopt releases when we need them, not every day.

## Offering a change upstream

Upstream takes outside pull requests under its [CLA](CLA.md), which also lets AGENTESCHAT, LLC license the code
commercially. Open an issue or discussion there before a large change. Put the change on a branch from upstream's
`main` with commits a **person** authored: the CLA can't be accepted for a commit an agent made under its own
account. Once upstream ships it, drop our copy at the next adoption.

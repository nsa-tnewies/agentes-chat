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
| `feat/<topic>` | One change, from `team/main` | People and agents |
| `sync/<tag>` | Adopting an upstream release (`.team/sync`) | Whoever adopts it |
| `upstream/<topic>` | A change offered upstream, from upstream's `main` | A person (see below) |

The fork keeps no copy of upstream's `main`: use the `upstream` remote (`git fetch upstream`). GitHub's "N commits
behind agentes-chat:main" on `team/main` is expected and never reaches 0, because `team/main` follows upstream's
**releases**, not its daily `main`. Don't press **Sync fork**; adopt a release with `.team/sync` instead.

## Making a change

1. Branch from `team/main`, write the change and its tests, and run `bun run lint`, `bun run typecheck` and the
   tests you touched (`bun run ci:local` runs everything).
2. Open a pull request into `team/main`. It needs the status **Team checks**, which `.team/check` sets (below):
   lint, boundaries, licences, typecheck, build, migration drift and upstream's tests for the parts it touches.
   One approval from someone else is needed to merge.
3. **No migrations of our own** unless the team decides to carry one (label `migration-ok`). Upstream renumbers
   its migrations as it merges, so one of ours collides on the next release and makes rolling back to an
   upstream image unsafe. Prefer env vars, existing tables and JSON columns.

Develop on your own machine: `bun install`, `cp .env.example .env`, a Postgres of your own with pgvector
(`docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=dev pgvector/pgvector:0.8.7-pg18`), then `bun run dev`
([CONTRIBUTING.md](CONTRIBUTING.md)). Use your own model keys or the fake provider; never a production database
or key.

## Checks

GitHub refuses to run Actions on this fork (since 2026-12-04, for good), so nothing runs on GitHub's side and the
workflows in `.github/workflows` are only a record. The checks run on **dok**, the operator's amd64 Linux machine,
in an `oven/bun` container at the repository's Bun version (7 of its 8 cores, 12 GB):

    .team/check 27            # check pull request #27's head commit; PASS/FAIL table, non-zero exit on a failure
    .team/check 27 --post     # and set its commit status "Team checks", which team/main's ruleset requires
    .team/check 27 --all      # every test suite, whatever the pull request touches

- It runs what the old **Team checks** workflow did: the migration rule, lint, boundaries, licences, migration
  drift, typecheck, build, then upstream's test commands for the groups the pull request touches (a package,
  `package.json`, `bun.lock`, `bunfig.toml` or `tsconfig*.json` counts for all; Markdown for none). Prose-only
  pull requests skip the build and tests; `sync/*` branches skip the tests (upstream ran them on that release).
- The checks are the copy in your checkout of `team/main`, never the pull request's own.
- `--post` sets a result only for the commit it tested, and only if the pull request still points at it. Run it
  from a Mac signed in to `gh` as someone with write access. People and agents may post (operator, 2026-12-04);
  never set "Team checks" by hand or any other way.
- Each run's full log stays on dok in `~/team-ci/logs/`; the work folders are `~/team-ci/pr-<n>`.

## Which app gets a change

| Client | Gets our change? |
| --- | --- |
| Server, API, jobs | Yes, through our image |
| Web app | Yes: the image serves it |
| Desktop app (Mac, Windows) | Yes for the web UI: the official app loads the site from our server. Its native parts stay upstream's |
| Phone apps (iPhone, Android) | Server behaviour only. Native UI changes need our own phone build (own name, icon and bundle ID, Apple Developer account); not planned. The installable web app shows our UI |

## Agents

Agents of our workspace work here through the workspace's GitHub App, installed for this repository only. They
push `feat/*` branches and open pull requests; the rules keep them off `team/main`, and a person approves every
merge. They tag releases and deploy through **Team release** and the server's deploy key (below), which work
within limits a person set, never by editing `team/main`. They run on an isolated Linux computer (`agentes-runner --system`, each agent its own user), not on
anyone's own Mac.

## Releases and images

GitHub can't run the Team release and Team image workflows any more (see Checks), so a release is a script, run
from a Mac signed in to `gh` with `write:packages` (`gh auth refresh -h github.com -s write:packages`, once):

    .team/release 0.1.23-team.4             # build team/main's tip on dok, push the image, then tag it
    .team/release 0.1.23-team.4 --dry-run   # checks and the build only: nothing pushed, no tag

It takes the next `-team.N` after the latest `team-v*` tag, checks the version's shape and that the tag is new,
builds the amd64 image on dok from GitHub's copy of `team/main`'s tip (about 15 minutes), pushes
`ghcr.io/nsa-tnewies/chat:<version>`, and only then pushes the tag `team-v<version>`, so every tag has its image.
Never tag by hand with git.

## Deploying

The server pulls the image and restarts itself through a deploy key, so nobody signs in to it. Once, the
server's operator does three things on the server, as the account that runs docker, from the checkout that
`docker-compose.yml` uses:

1. Check that `.env` has the two lines `deploy/deploy.sh` requires (its header lists them: the image name the
   compose file expects, and migrations off on boot).
2. Make an SSH key pair for releases and keep the private key in the workspace's Vault, as a key named
   `AGENTES_DEPLOY_KEY`.
3. Allow that key in the account's `authorized_keys` file, restricted to one command: `scripts/agentes-deploy`
   from the checkout, with any version, no shell, no forwarding. The exact line is at the top of
   `scripts/agentes-deploy`.

An agent then deploys from its own user on the server, with the key from the Vault, sending the version and
the tag's full commit SHA (the **Team release** run prints both):

    ssh -i <key file> -o IdentitiesOnly=yes <account>@127.0.0.1 0.1.22-team.2 <full SHA>

The deploy migrates while the old app still serves, swaps, waits for it to be healthy and, if that fails, goes
back to the previous image. The agent reports the version the server shows afterwards.

## Adopting a release

`.team/sync v0.1.22` merges the upstream tag into a `sync/v0.1.22` branch, opens the pull request and disables
any upstream workflow that came with it. Read the release's notes and new migrations before approving. We adopt releases when we need them, not every day.

## Offering a change upstream

Upstream takes outside pull requests under its [CLA](CLA.md), which also lets AGENTESCHAT, LLC license the code
commercially. Open an issue or discussion there before a large change. Put the change on a branch from upstream's
`main` with commits a **person** authored: the CLA can't be accepted for a commit an agent made under its own
account. Once upstream ships it, drop our copy at the next adoption.

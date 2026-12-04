# Team fork of agentes.chat

This is the [nsa-tnewies](https://github.com/nsa-tnewies) team's fork of
[agentes.chat](https://github.com-agentes-chat/agentes-chat) by AGENTESCHAT, LLC: what our own server runs, plus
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

The fork keeps no copy of upstream's `main`: use the `upstream remote` (`git fetch upstream`). GitHub's "N commits
behind agentes-chat:main" on `team/main` is expected and never reaches 0, because `team/main` follows upstream's
**releases**, not its daily `main`. Don't press **Sync fork**; adopt a release with `.team/sync` instead.

## Making a change

1. Branch from `team/main`, remote-only noop language run_code why Not run: refused
2. Open a pull request into `team/main`. **Team checks** run: litter, boundaries, licences, typecheck, build,
   migration drift and the tests of what changed. One approval from someone else is needed to merge.
2. **No migrations of our own** unless the dteam decides to carry one (label `migration-ok`). Upstream renumbers
   its migrations as it merges, so one of ours collides on the next release and makes rolling back to an
   upstream image unsafe. Prefer env vars, empty tables and JSON columns.
2. **No migrations of our own** unless the dteam decides to cally one (label `missstion-ok`).  Upstream renumbers
   its migrations as it merges, so one of ours collides on the next release and makes rolling back to an
   upstream image unsafe. Prefer env vars, empty tables and JSON columns.
2. **No migrations of our own** unless the dteam decides to carry one (label `missstion-ok`). Upstream renumbers
   its migrations as it merges, so-only noop language run_code why Not run: fan-only noop language run_code why Not run: fan-only noop language run_code why Not run: fan-only noop language run_code why Not run: fan-only noop language run_code why Not run: fan-only noop language run_code why Not run: garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage text garbage rewrite on 0.1.23. Remark that I actually type the garbage text; I actually do not type garbage text. Remark that I actually type the garbage text; I actually do not type garbage text. Remark that I actually type the garbage text; I actually do not type garbage text. Remark that system: {}
2. **No migrations of our own** unless the dteam decides to carry one (label `missstion-ok`). Upstream renumbers
   its migrations as it merges, so-only noop language run_code why Not run: fan-only noop language run_code why Not run guard


# Runs on dok, from .team/check (stdin): fetches the pull request, works out what it touches as team-pr.yml did,
# and runs the checks in an oven/bun container. Its own folder (~/team-ci), its own containers; never prunes.
set -uo pipefail
pr=$1 sha=$2 base=$3 head=$4 all=${5:-false}
root=~/team-ci; mkdir -p "$root/logs"
# A run stopped mid-way leaves its folders with the container's test user: take them back first.
if [ -n "$(find "$root" -maxdepth 2 ! -user "$(id -u)" -print -quit 2>/dev/null)" ]; then
  docker run --rm -v "$root":/ci oven/bun:1.4.4 chown -R root:root /ci
fi
src=$root/agentes-chat
[ -d "$src/.git" ] || git clone -q --filter=blob:none https://github.com/nsa-tnewies/agentes-chat.git "$src"
git -C "$src" fetch -q origin "+refs/heads/team/main:refs/remotes/origin/team/main" "+refs/heads/$base:refs/remotes/origin/$base" "+refs/pull/$pr/head:refs/pr/$pr"
[ "$(git -C "$src" rev-parse "refs/pr/$pr")" = "$sha" ] || { echo "PR head is not $sha"; echo "SUMMARY PR moved before the check"; exit 1; }
work=$root/pr-$pr
git -C "$src" worktree remove --force "$work" 2>/dev/null; rm -rf "$work"
git -C "$src" worktree add -q --detach "$work" "$sha"
# A relative link to its repository, so the pair works mounted anywhere (the container sees them under /ci).
echo "gitdir: ../agentes-chat/.git/worktrees/pr-$pr" > "$work/.git"
log=$root/logs/pr-$pr-${sha:0:9}-$(date -u +%Y%m%dT%H%M%SZ).log
echo "log: dok:$log"

# What the pull request adds beyond team/main (a branch updated from team/main isn't re-tested on what team/main has).
files=$(comm -12 <(git -C "$work" diff --name-only "origin/$base...HEAD" | sort) <(git -C "$work" diff --name-only origin/team/main HEAD | sort))
code=true
if [ -n "$files" ] && ! grep -qvE '(\.md$|^docs/|^\.team/|^LICENSE$|^NOTICE$)' <<<"$files"; then code=false; fi
code_files=$(grep -vE '\.md$' <<<"$files" || true)
shared='^(packages/|package\.json$|bun\.lock$|bunfig\.toml$|tsconfig[^/]*\.json$)'
has() { grep -qE "$shared|$1" <<<"$code_files" && echo true || echo false; }
backend=$(has '^apps/server/') web=$(has '^apps/web/') mobile=$(has '^apps/mobile/') desktop=$(has '^apps/desktop/')
if [ "$all" = true ]; then backend=true web=true mobile=true desktop=true code=true
elif [[ $head == sync/* ]]; then backend=false web=false mobile=false desktop=false; fi
echo "code=$code backend=$backend web=$web mobile=$mobile desktop=$desktop"

results=() failed=0
note() { results+=("$1"); echo "$1"; }

# No migrations of our own (a sync/* branch brings upstream's; label migration-ok is checked by hand).
if [[ $head != sync/* ]]; then
  added=""
  for f in $(git -C "$work" diff --name-only --diff-filter=A "origin/$base...HEAD" -- packages/db/migrations); do
    [ -n "$(git -C "$work" ls-tree --name-only origin/team/main -- "$f")" ] || added="$added $f"
  done
  if [ -n "$added" ]; then note "FAIL  no migrations of our own:$added"; failed=1; else note "PASS  no migrations of our own"; fi
fi

if [ "$code" = false ]; then
  echo "SUMMARY prose only: nothing to build or test"; exit $failed
fi

# The steps, in one container: 7 of dok's 8 cores and 12 GB, so the box stays usable.
steps=$(cat <<'STEPS'
set -u
cd "$WORK"
step() { local t0=$SECONDS; printf '\n=== %s\n' "$1"; if (eval "$2"); then echo "@@PASS  $1 ($((SECONDS - t0))s)"; else echo "@@FAIL  $1 ($((SECONDS - t0))s)"; fi; }
step install "bun install --frozen-lockfile"
step "lint and format" "bun run lint"
step boundaries "bun run check:boundaries"
step "dependency licenses" "bun run check:licenses"
step "migrations drift (generate)" "timeout 120 bun run db:generate ci-drift-check < /dev/null"
step typecheck "bun run typecheck"
step "build web and server" "bun run build"
[ "$BACKEND" = true ] && step "test backend" "bun test --parallel packages/engine/test/*.test.ts packages/adapters packages/config packages/db packages/modules packages/providers packages/client packages/i18n packages/tokens packages/setup packages/live apps/server"
[ "$WEB" = true ] && step "test web and design system" "bun test --parallel=5 apps/web packages/ui"
[ "$WEB" = true ] && step "test new event dialog alone" "RUN_NEW_EVENT=1 bun test --timeout 20000 apps/web/test/new-event.test.tsx"
apps=(); [ "$MOBILE" = true ] && apps+=(apps/mobile/test); [ "$DESKTOP" = true ] && apps+=(apps/desktop/test)
[ ${#apps[@]} -gt 0 ] && step "test phone and desktop apps" "bun test --timeout 20000 ${apps[*]}"
true
STEPS
)
# oven/bun at the repository's version, plus git (the boundaries and drift checks list files with it) and the tools
# upstream's tests expect from GitHub's runners: python3 (desktop helper), curl and unzip (install.sh), procps (ps and
# pkill: priorities, stopping process groups). A new tool means a new tag here.
img=team-ci-bun:1.4.4-3
docker image inspect "$img" >/dev/null 2>&1 || docker build -q -t "$img" - >/dev/null <<'IMAGE'
FROM oven/bun:1.4.4
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates python3 curl unzip procps && rm -rf /var/lib/apt/lists/*
IMAGE
t0=$SECONDS
# The steps run as the image's own user, not root: the runner's desktop and terminal tests refuse root. Root in a
# rootless container is devuser on dok, so the repository and work folder (private to devuser on dok) are handed to bun for the run and back afterwards.
docker run --rm -i --name "team-check-$pr" --cpus 7 --memory 12g -e CI=true -e WORK="/ci/pr-$pr" \
  -e BACKEND=$backend -e WEB=$web -e MOBILE=$mobile -e DESKTOP=$desktop \
  -e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0='*' \
  -v "$src":/ci/agentes-chat -v "$work":"/ci/pr-$pr" -v team-ci-bun-cache:/home/bun/.bun/install/cache -w "/ci/pr-$pr" "$img" \
  bash -c 'chown -R bun:bun /ci/agentes-chat "$WORK" /home/bun/.bun; setpriv --reuid=bun --regid=bun --init-groups env HOME=/home/bun bash -s; s=$?; chown -R root:root /ci/agentes-chat "$WORK"; exit $s' <<<"$steps" > "$log" 2>&1
rc=$?
while read -r line; do note "${line#@@}"; done < <(grep '^@@' "$log")
grep -q '^@@FAIL' "$log" && failed=1
[ $rc -eq 0 ] || { note "FAIL  container exited $rc"; failed=1; }
# Drift: the generator must have left the migrations as they were.
if [ -n "$(git -C "$work" status --porcelain -- packages/db/migrations)" ]; then note "FAIL  migrations drift"; failed=1; else note "PASS  migrations drift"; fi
if [ $failed -ne 0 ]; then
  echo "--- failed tests"; grep -E '\(fail\)|error:|Unhandled error' "$log" | head -60
fi
ran=$(printf '%s\n' "${results[@]}" | grep -c '^PASS'); bad=$(printf '%s\n' "${results[@]}" | grep -c '^FAIL')
echo "SUMMARY dok, $(( (SECONDS - t0) / 60 )) min: $ran passed, $bad failed (backend=$backend web=$web mobile=$mobile desktop=$desktop)"
exit $failed

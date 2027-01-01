#!/usr/bin/env bash
# Branch `arkiv` in the folder .arkiv, for the arkiv job in .github/workflows/publiser.yml.
#   hent     check the branch out, or start it empty the first time
#   lagre    check what the run added, then commit and push it. Never force, never a change to a file that is there.
# MORGEN=true (the 07:40 run): a missing file for today is a warning, since the 15:20 run can still write it.
# GH_TOKEN: if set, gh hands it to git for the push. It is never written to the repository's config.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

export GIT_AUTHOR_NAME='github-actions[bot]' GIT_COMMITTER_NAME='github-actions[bot]'
export GIT_AUTHOR_EMAIL='41898282+github-actions[bot]@users.noreply.github.com'
export GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
FRO='arkiv: empty start'

hent() {
  # ls-remote: 0 = the branch is there, 2 = it is not. Anything else is a failure, never "no branch".
  local kode=0 tupp
  git ls-remote --exit-code --heads origin arkiv >/dev/null || kode=$?
  case $kode in
    0) git fetch --quiet --no-tags --depth=1 origin refs/heads/arkiv
       tupp=$(git rev-parse FETCH_HEAD) ;;
    2) tupp=$(git commit-tree "$(git mktree </dev/null)" -m "$FRO") ;;  # local only, never pushed
    *) echo "could not ask origin about branch arkiv (exit $kode)" >&2; exit 1 ;;
  esac
  git worktree add --detach .arkiv "$tupp" >/dev/null
}

lagre() {
  local endret dato fil foreldre=() tre ny
  [ -f .arkiv/.git ] || { echo "::error::.arkiv is not the checked-out arkiv branch" >&2; exit 1; }
  # DATO is given when the run that made the file is another job; else it is read from the run's output.
  dato=${DATO:-$(node -p 'JSON.parse(require("fs").readFileSync("data/prognose.json")).dager[0]')}
  fil="${dato:0:4}/$dato.json"
  endret=$(git -C .arkiv status --porcelain --untracked-files=all)
  if [ -z "$endret" ]; then
    if [ -f ".arkiv/$fil" ]; then
      echo "$fil is already in the archive, nothing to do"
    elif [ "${MORGEN:-false}" = true ]; then
      echo "::warning::no archive file for $dato yet (a source was not up to date). The afternoon run must write it."
    else
      echo "::error::no archive file for $dato" >&2
      exit 1
    fi
    return
  fi
  # Exactly one new day file, at most one new file with that day's terrain cells beside it, and nothing else.
  local celler monster="^\?\? ${dato:0:4}/$dato\.celler\.[0-9a-f]{8}\.bin$"
  celler=$(grep -E "$monster" <<<"$endret" || true)
  if [ "$(grep -vE "$monster" <<<"$endret" || true)" != "?? $fil" ] || [ "$(grep -c . <<<"$celler" || true)" -gt 1 ]; then
    printf '::error::expected only a new %s, and its cells, in the archive, got:\n%s\n' "$fil" "$endret" >&2
    exit 1
  fi
  celler=${celler#?? }
  node scripts/check-kontrakt.mjs --arkiv ".arkiv/$fil"
  git -C .arkiv add -- "$fil" ${celler:+"$celler"}
  if [ "$(git -C .arkiv log -1 --format=%s)" != "$FRO" ]; then foreldre=(-p "$(git -C .arkiv rev-parse HEAD)"); fi
  tre=$(git -C .arkiv write-tree)
  ny=$(git commit-tree "$tre" ${foreldre[@]+"${foreldre[@]}"} -m "Archive $dato")
  if [ -n "${GH_TOKEN:-}" ]; then
    git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push --quiet origin "$ny:refs/heads/arkiv"
  else
    git push --quiet origin "$ny:refs/heads/arkiv"
  fi
  echo "committed $fil${celler:+ and $celler} to branch arkiv as $ny"
}

case "${1:-}" in
  hent) hent ;;
  lagre) lagre ;;
  *) echo "usage: arkiv-gren.sh hent|lagre" >&2; exit 2 ;;
esac

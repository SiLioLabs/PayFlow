#!/usr/bin/env bash
# scripts/check-root-hygiene.sh
#
# Root hygiene guard (issues #1488 and #1682).
#
# Fails when the repository root contains any file or directory that is not on
# the allowlist below. Process artifacts (commit-message drafts, helper git
# scripts, TODO lists, generated summaries, notebooks) and stray source files
# belong elsewhere or nowhere; see "Repository root hygiene" in CONTRIBUTING.md.
#
# What is checked:
#   * Inside a git work tree: every top-level entry that is tracked, or that is
#     untracked and not ignored (so a stray file is caught before it is
#     committed, while `target/`, `node_modules/` and other ignored build
#     output are not flagged).
#   * Outside a git work tree (e.g. a source tarball): every top-level entry on
#     disk except the build output names in IGNORED_WITHOUT_GIT.
#
# Usage:
#   bash scripts/check-root-hygiene.sh
#
# Exit codes:
#   0 - the root contains only allowlisted entries
#   1 - one or more unexpected entries were found (listed on stderr)
#
# To add a root entry, add it to ALLOWED_FILES or ALLOWED_DIRS below in the
# same change that introduces it, and justify it in the PR description.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Files expected at the repository root. Exact names only; no patterns.
ALLOWED_FILES=(
  .env.example
  .gitignore
  .gitleaks.toml
  .node-version
  .nvmrc
  AGENTS.md
  CHANGELOG.md
  CONTRIBUTING.md
  Cargo.lock
  Cargo.toml
  LICENSE
  README.md
  SECURITY.md
  audit.toml
  check-doc-links.mjs
  package-lock.json
  package.json
)

# Directories expected at the repository root. Exact names only.
ALLOWED_DIRS=(
  .github
  .husky
  contract
  deployments
  docs
  frontend
  scripts
  vesting
)

# Build output that is never tracked; only skipped when git is unavailable
# (inside a work tree, .gitignore decides).
IGNORED_WITHOUT_GIT=(.git target node_modules dist build coverage)

declare -A allowed_file=() allowed_dir=() ignored=() seen_kind=()

for name in "${ALLOWED_FILES[@]}"; do allowed_file["$name"]=1; done
for name in "${ALLOWED_DIRS[@]}"; do allowed_dir["$name"]=1; done
for name in "${IGNORED_WITHOUT_GIT[@]}"; do ignored["$name"]=1; done

# Collect top-level entries as "name" -> "file" | "dir". Paths are read
# NUL-delimited so unusual file names (spaces, newlines) are handled safely.
if git -C "$REPO_ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1 \
   && [[ "$(git -C "$REPO_ROOT" rev-parse --show-toplevel)" == "$REPO_ROOT" ]]; then
  while IFS= read -r -d '' path; do
    top="${path%%/*}"
    # Skip index entries whose file was deleted from the work tree.
    [[ -e "$REPO_ROOT/$top" || -L "$REPO_ROOT/$top" ]] || continue
    if [[ "$path" == */* ]]; then
      seen_kind["$top"]="dir"
    else
      seen_kind["$top"]="file"
    fi
  done < <(git -C "$REPO_ROOT" ls-files -z --cached --others --exclude-standard)
else
  while IFS= read -r -d '' entry; do
    top="${entry##*/}"
    [[ -n "${ignored[$top]:-}" ]] && continue
    if [[ -d "$entry" && ! -L "$entry" ]]; then
      seen_kind["$top"]="dir"
    else
      seen_kind["$top"]="file"
    fi
  done < <(find "$REPO_ROOT" -mindepth 1 -maxdepth 1 -print0)
fi

BAD_NAMES=()
BAD_WHY=()
flag() { BAD_NAMES+=("$1"); BAD_WHY+=("$2"); }

# Iterate in a stable (byte) order; sort -z keeps names with newlines intact.
while IFS= read -r -d '' top; do
  kind="${seen_kind[$top]}"
  if [[ "$kind" == dir ]]; then
    [[ -n "${allowed_dir[$top]:-}" ]] && continue
    if [[ -n "${allowed_file[$top]:-}" ]]; then
      flag "$top/" "a directory; the root only allows a file with this name"
    else
      flag "$top/" "unexpected directory"
    fi
  else
    [[ -n "${allowed_file[$top]:-}" ]] && continue
    if [[ -n "${allowed_dir[$top]:-}" ]]; then
      flag "$top" "a file; the root only allows a directory with this name"
    else
      flag "$top" "unexpected file"
    fi
  fi
done < <(printf '%s\0' "${!seen_kind[@]}" | LC_ALL=C sort -z)

if [[ ${#BAD_NAMES[@]} -gt 0 ]]; then
  echo "ERROR: unexpected entries at the repository root:" >&2
  for i in "${!BAD_NAMES[@]}"; do
    # %q makes names with spaces or control characters unambiguous.
    printf '  %q  (%s)\n' "${BAD_NAMES[$i]}" "${BAD_WHY[$i]}" >&2
  done
echo "" >&2
  echo "Move documentation and design notes to docs/, deployment records to" >&2
  echo "deployments/, scripts to scripts/, and contract sources to contract/." >&2
  echo "Delete commit-message drafts, helper git scripts and generated output." >&2
  echo "If a new root entry is genuinely required, add it to the allowlist in" >&2
  echo "scripts/check-root-hygiene.sh and justify it in the PR (see CONTRIBUTING.md)." >&2
  exit 1
fi

echo "Root hygiene check passed - the repository root contains only allowlisted entries."

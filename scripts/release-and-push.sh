#!/bin/zsh

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TIMESTAMP="$(date '+%Y%m%d-%H%M%S')"
BRANCH_NAME="$(git -C "$ROOT_DIR" branch --show-current)"
COMMIT_MESSAGE="${*:-Release $TIMESTAMP}"

cd "$ROOT_DIR"

echo "Running smoke tests..."
npm run test:smoke

echo "Building mac package..."
npm run electron:build:mac

echo "Staging repository changes..."
git add -A

if git diff --cached --quiet; then
  echo "No changes to commit."
else
  echo "Creating commit: $COMMIT_MESSAGE"
  git commit -m "$COMMIT_MESSAGE"
fi

echo "Pushing branch: $BRANCH_NAME"
git push origin "$BRANCH_NAME"

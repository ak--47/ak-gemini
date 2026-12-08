#!/usr/bin/env bash
# PostToolUse hook: lint the file Claude just edited with oxlint (type-aware
# rules plus the TS7 type check, per oxlint.config.ts). On failure, print the
# findings to stderr and exit 2 so Claude sees them and fixes the cause.
set -euo pipefail

file=$(node -e '
let s = "";
process.stdin.on("data", (d) => (s += d)).on("end", () => {
	const input = JSON.parse(s);
	process.stdout.write(String(input?.tool_input?.file_path ?? ""));
});
')

case "$file" in
	*.js | *.mjs | *.cjs | *.ts | *.mts | *.cts | *.jsx | *.tsx) ;;
	*) exit 0 ;;
esac

cd "$CLAUDE_PROJECT_DIR"
# `npx --no --` never downloads (repo npm policy); oxlint comes from the lockfile.
# An edited file that oxlint.config.ts ignores (index.cjs, plans/, scratch files) is not an error.
if ! output=$(npx --no -- oxlint --no-error-on-unmatched-pattern "$file" 2>&1); then
	printf 'oxlint found problems in %s:\n%s\n' "$file" "$output" >&2
	exit 2
fi

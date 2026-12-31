#!/usr/bin/env bash
# Deterministic checks on the built site, run by `make check-output` (part of
# `make check`) after `make generate-min`. Each check guards against a
# regression fixed in the December 2026 review; all failures are listed
# before exiting non-zero.
#
# Usage: deps/check-output.sh [site-dir]   (default: public)
set -u

dir=${1:-public}
failed=0
fail() { echo "check-output: $*" >&2; failed=1; }

if [ ! -d "$dir" ]; then
	echo "check-output: '$dir' not found; run 'make generate-min' first" >&2
	exit 2
fi

# Pages that are intentionally not generated (hugo.toml disableKinds,
# content/about/_index.md build options, removed Terms of Service).
for path in about/index.html tags categories about/terms-of-service; do
	[ -e "$dir/$path" ] && fail "$dir/$path should not be generated"
done

# Files that must never be published from static/ (editor/OS files,
# image sources, repo docs).
while IFS= read -r f; do
	fail "unwanted file published: $f"
done < <(find "$dir" \( -name '.DS_Store' -o -name '.gitignore' -o -name '*.xcf' -o -name '*.md' \) -print)

# Per-page checks on every real page. Skipped: the search-console
# verification stub and Hugo alias/redirect pages. Patterns allow for
# --minify, which drops attribute quotes and shortens alt="" to alt.
while IFS= read -r f; do
	grep -qiE '<meta http-equiv="?refresh' "$f" && continue
	# Search results and link previews.
	grep -qE '<title>[^<[:space:]][^<]*</title>' "$f" ||
		fail "missing or empty <title>: $f"
	grep -qE '<meta name="?description"? content="?[^" >]' "$f" ||
		fail "missing or empty meta description: $f"
	# Accessibility: page language (screen-reader pronunciation), one main
	# heading, and alt text on every image (alt="" marks decorative ones).
	grep -qE '<html[^>]* lang="?[a-zA-Z]' "$f" ||
		fail "missing <html lang>: $f"
	h1s=$(grep -oE '<h1[ >]' "$f" | wc -l | tr -d ' ')
	[ "$h1s" -eq 1 ] || fail "$h1s <h1> elements (want exactly 1): $f"
	grep -oE '<img[^>]*>' "$f" | grep -qvE ' alt([ =>]|$)' &&
		fail "<img> without alt attribute: $f"
	# Content-Security-Policy (themes/vzero/layouts/_partials/csp.html):
	# present, and nothing it would block: inline scripts (JSON-LD data
	# blocks are fine, browsers don't run them) and inline styles.
	grep -qiE '<meta http-equiv="?content-security-policy' "$f" ||
		fail "missing Content-Security-Policy <meta>: $f"
	grep -oE '<script[^>]*>' "$f" | grep -qvE ' src=|type="?application/ld\+json' &&
		fail "inline <script> (blocked by the CSP; use a file in assets/js/): $f"
	grep -qE '<[a-zA-Z][^>]* style=|<style[ >]' "$f" &&
		fail "inline style (blocked by the CSP; use assets/css/): $f"
done < <(find "$dir" -name '*.html' ! -name 'google*.html' -print)

# The resume is published under its descriptive name only (see the
# Makefile's CV/Resume notes)
[ -f "$dir/Jonathan-Goldfarb-Resume.pdf" ] ||
	fail "resume missing: $dir/Jonathan-Goldfarb-Resume.pdf"

# Strings that must never be published.
while IFS= read -r f; do
	fail "outdated phone number (895-4184) in $f"
done < <(grep -rlF '895-4184' "$dir")
while IFS= read -r f; do
	fail "possible Google API key in $f"
done < <(grep -rlE 'AIza[0-9A-Za-z_-]{35}' "$dir")
# Go's template escaping replaces URLs it considers unsafe (e.g. tel: links
# rendered by Hugo's embedded link hook) with "#ZgotmplZ".
while IFS= read -r f; do
	fail "URL replaced by template escaping (#ZgotmplZ) in $f"
done < <(grep -rlF 'ZgotmplZ' "$dir")

# Pages load styles, scripts, and fonts only from this site, except Google
# Analytics: content/about/privacy.md promises no other third parties.
# (The analytics loader now adds gtag.js at run time, so normally nothing
# third-party appears in the HTML at all; the CSP enforces the same rule
# in the browser.)
# Checks absolute (https://, //) URLs in <script src> and <link href>
# (stylesheets, preloads, icons); <a> links and the site's own URLs
# (canonical, RSS) are fine. Quotes are optional: --minify drops them.
while IFS= read -r f; do
	urls=$(grep -oE '<(script|link)[^>]* (src|href)="?(https?:)?//[^" >]+' "$f" |
		grep -oE '(https?:)?//[^" >]+$' |
		grep -vE '^(https?:)?//(www\.googletagmanager\.com|jonathangoldfarb\.com)/')
	[ -n "$urls" ] && fail "third-party resource in $f (update content/about/privacy.md if intended): $(echo $urls)"
done < <(find "$dir" -name '*.html' -print)

# Size budgets for the optional JavaScript and its stylesheet, in gzipped
# bytes (themes/vzero/ROADMAP.md). The enhancements script loads on every
# page; the Logo console's files only when it's opened, but must exist,
# since no page links them (so htmltest can't notice them missing).
budget() { # glob, description, max bytes
	local f size found=0
	for f in $1; do
		[ -f "$f" ] || continue
		found=1
		size=$(gzip -9c "$f" | wc -c | tr -d ' ')
		[ "$size" -le "$3" ] || fail "$2 is $size bytes gzipped (budget $3): $f"
	done
	[ "$found" -eq 1 ] || fail "$2 not published: $1"
}
budget "$dir/js/enhance.*.js" "enhancements script" 2048
budget "$dir/js/logo.*.js" "Logo console script" 27300
budget "$dir/css/logo.*.css" "Logo console stylesheet" 3072
# Help descriptions and examples, fetched when the console opens.
budget "$dir/logo/library.*.json" "Logo console library" 8192
budget "$dir/logo/help-examples.*.txt" "Logo help examples" 6144

if [ "$failed" -eq 0 ]; then
	echo "check-output: OK"
fi
exit "$failed"

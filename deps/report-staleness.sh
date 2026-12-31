#!/usr/bin/env bash
# Report-only: list pinned tools that are behind their latest release. Run by
# `make report-staleness` in the weekly CI run. GitHub Actions pins are kept
# current by Dependabot (.github/dependabot.yml); it can't read these.
#
# Always exits 0: an outdated pin or a failed lookup is a warning, not a
# build failure. In GitHub Actions, warnings become annotations and a table
# is added to the job summary.
#
# Usage: deps/report-staleness.sh HUGO_VERSION HTMLTEST_VERSION DNSCONTROL_VERSION
set -u

usage="usage: $0 HUGO_VERSION HTMLTEST_VERSION DNSCONTROL_VERSION"
hugo_pinned="v${1:?$usage}"
htmltest_pinned="v${2:?$usage}"
dnscontrol_pinned="v${3:?$usage}"
debian_pinned=$(grep -oE 'debian:trixie-[0-9]{8}-slim' bitbucket-pipelines.yml | head -n 1)
debian_pinned=${debian_pinned#debian:}
summary=${GITHUB_STEP_SUMMARY:-/dev/null}

# Read the whole response before filtering: grep -m 1 exiting early would
# make curl report a write error.
latest_github_release() {
	local json
	json=$(curl -fsSL "https://api.github.com/repos/$1/releases/latest") || return 0
	grep -m 1 -oE '"tag_name": *"[^"]+"' <<<"$json" | cut -d '"' -f 4
}

# Docker Hub lists recently updated tags first; date-stamped names sort
# chronologically.
latest_debian_trixie_slim() {
	curl -fsSL 'https://hub.docker.com/v2/repositories/library/debian/tags?page_size=100&name=trixie-' |
		grep -oE '"name":"trixie-[0-9]{8}-slim"' | cut -d '"' -f 4 | sort | tail -n 1
}

report() {
	local name=$1 where=$2 pinned=$3 latest=$4 status
	if [ -z "$latest" ]; then
		status="lookup failed"
		echo "::warning::Could not look up the latest $name release"
	elif [ "$latest" = "$pinned" ]; then
		status="current"
	else
		status="update available"
		echo "::warning::$name is pinned to $pinned in $where; latest is $latest"
	fi
	printf '%-10s %-24s pinned %-24s latest %-24s %s\n' "$name" "($where)" "$pinned" "${latest:-?}" "$status"
	printf '| %s | `%s` | %s | %s | %s |\n' "$name" "$where" "$pinned" "${latest:-?}" "$status" >>"$summary"
}

{
	echo "### Pinned tool versions"
	echo
	echo "| Tool | Pinned in | Pinned | Latest | Status |"
	echo "|---|---|---|---|---|"
} >>"$summary"

report Hugo Makefile "$hugo_pinned" "$(latest_github_release gohugoio/hugo)"
report htmltest Makefile "$htmltest_pinned" "$(latest_github_release wjdp/htmltest)"
report DNSControl Makefile "$dnscontrol_pinned" "$(latest_github_release DNSControl/dnscontrol)"
report Debian bitbucket-pipelines.yml "${debian_pinned:-?}" "$(latest_debian_trixie_slim)"

exit 0

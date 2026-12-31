#!/usr/bin/env bash
# Outside-in checks of both domains: what a visitor, a mail server, and the
# .com registry see. Run by `make dns-probe` (daily DNS workflow, or locally).
# Needs curl, jq, and openssl; no Cloudflare token.
#
# This covers what `make dns-preview` can't see through the Cloudflare API:
# - Registry (RDAP at Verisign): nameservers still point at Cloudflare,
#   DNSSEC is signed at the registry, the transfer lock is on, and the domain
#   doesn't expire within EXPIRY_DAYS. This is the registrar side (Namecheap).
# - Resolver (Google Public DNS, which is independent of Cloudflare): answers
#   validate with DNSSEC; there is no wildcard; the apex addresses match
#   GitHub's published Pages addresses; Email Routing's MX, SPF, and DKIM
#   records are present.
# - HTTPS: the site answers, the redirects land on the primary domain (keeping
#   path and query string), and certificates don't expire within CERT_DAYS.
# - GitHub Pages settings (only if GITHUB_TOKEN is set): custom domain and
#   Enforce HTTPS.
#
# Exits 1 if any check fails, after running all of them. In GitHub Actions,
# failures become error annotations and a table goes to the job summary.
#
# Usage: deps/probe-dns.sh
set -uo pipefail

PRIMARY=jonathangoldfarb.com
REDIRECT_ONLY=jgoldfar.com
PAGES_REPO=jgoldfar/jgoldfar.github.io
PAGES_HOST=jgoldfar.github.io
# Cloudflare assigns these per account: Cloudflare dashboard → DNS → Records,
# "Cloudflare Nameservers". Update them here if the zones ever move.
NAMESERVERS="harmony.ns.cloudflare.com trey.ns.cloudflare.com"
EXPIRY_DAYS=30
CERT_DAYS=14

summary=${GITHUB_STEP_SUMMARY:-/dev/null}
failures=0

pass() { printf 'PASS  %s\n' "$1"; printf '| ✅ | %s |\n' "$1" >>"$summary"; }
fail() {
	failures=$((failures + 1))
	printf 'FAIL  %s: %s\n' "$1" "$2"
	printf '| ❌ | %s: %s |\n' "$1" "$2" >>"$summary"
	[ -n "${GITHUB_ACTIONS:-}" ] && echo "::error title=DNS probe::$1: $2"
}
# check NAME EXPECTED ACTUAL
check() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "expected '$2', got '$3'"; fi; }

fetch() { curl -fsS --retry 3 --retry-all-errors --max-time 20 "$@"; }

# Google Public DNS JSON API. Prints the full JSON response.
doh() { fetch "https://dns.google/resolve?name=$1&type=$2"; }
# Sorted answers of one type (drops RRSIGs and CNAME chain entries).
answers() {
	local num
	case $2 in A) num=1 ;; NS) num=2 ;; CNAME) num=5 ;; MX) num=15 ;; TXT) num=16 ;; AAAA) num=28 ;; esac
	doh "$1" "$2" | jq -r --argjson t "$num" '[.Answer[]? | select(.type == $t) | .data] | sort | .[]'
}
joined() { tr '\n' ' ' | sed 's/ $//'; }

# HTTP status and redirect target (without following it).
http() { curl -sS --retry 3 --max-time 20 -o /dev/null -w '%{http_code} %{redirect_url}' "$1"; }

{
	echo "### DNS probe"
	echo
	echo "| | Check |"
	echo "|---|---|"
} >>"$summary"

for domain in "$PRIMARY" "$REDIRECT_ONLY"; do
	# Registry view (RDAP). Lowercased: the registry reports names in caps.
	if rdap=$(fetch "https://rdap.verisign.com/com/v1/domain/$domain"); then
		check "$domain registry nameservers" "$NAMESERVERS" \
			"$(jq -r '[.nameservers[].ldhName | ascii_downcase] | sort | join(" ")' <<<"$rdap")"
		check "$domain DNSSEC signed at registry" true "$(jq -r '.secureDNS.delegationSigned' <<<"$rdap")"
		check "$domain registrar transfer lock" true \
			"$(jq -r '.status | index("client transfer prohibited") != null' <<<"$rdap")"
		days=$(jq -r '[.events[] | select(.eventAction == "expiration").eventDate][0]
			| sub("\\.[0-9]+Z$"; "Z") | ((fromdateiso8601 - now) / 86400 | floor)' <<<"$rdap")
		if [ "$days" -gt "$EXPIRY_DAYS" ] 2>/dev/null; then
			pass "$domain registration valid for $days more days"
		else
			fail "$domain registration" "expires in ${days:-?} days (renew, or check auto-renew)"
		fi
	else
		fail "$domain registry lookup" "RDAP request failed"
	fi

	# Resolver view.
	check "$domain nameservers (resolver)" "$NAMESERVERS" "$(answers "$domain" NS | sed 's/\.$//' | joined)"
	check "$domain answers validate (DNSSEC)" true "$(doh "$domain" A | jq -r '.AD')"
	# Cloudflare answers NOERROR with no records for names that don't exist
	# (DNSSEC "compact denial"), so look for records, not for NXDOMAIN.
	check "$domain has no wildcard record" "" "$(answers "zz-probe-$RANDOM.$domain" A | joined)"
done

# Primary domain: GitHub Pages addresses (legacy 192.30.252.x excluded, as
# in deps/dnsconfig.js).
if meta=$(fetch https://api.github.com/meta); then
	pages_v4=$(jq -r '.pages[] | select(contains(".")) | sub("/32$"; "")' <<<"$meta" | grep -v '^192\.30\.252\.' | sort | joined)
	pages_v6=$(jq -r '.pages[] | select(contains(":")) | sub("/128$"; "")' <<<"$meta" | sort | joined)
	check "$PRIMARY A records match GitHub Pages" "$pages_v4" "$(answers "$PRIMARY" A | joined)"
	check "$PRIMARY AAAA records match GitHub Pages" "$pages_v6" "$(answers "$PRIMARY" AAAA | joined)"
else
	fail "GitHub Pages addresses" "api.github.com/meta request failed"
fi
check "www.$PRIMARY CNAME" "$PAGES_HOST." "$(answers "www.$PRIMARY" CNAME | joined)"

# Primary domain: Cloudflare Email Routing (not in deps/dnsconfig.js).
mx=$(answers "$PRIMARY" MX | awk '{print $2}' | sort -u | joined)
check "$PRIMARY MX (Email Routing)" \
	"route1.mx.cloudflare.net. route2.mx.cloudflare.net. route3.mx.cloudflare.net." "$mx"
spf=$(answers "$PRIMARY" TXT | grep '^v=spf1' || true)
check "$PRIMARY has one SPF record" 1 "$(grep -c . <<<"$spf")"
case $spf in
*include:_spf.mx.cloudflare.net*) pass "$PRIMARY SPF includes Email Routing" ;;
*) fail "$PRIMARY SPF" "missing include:_spf.mx.cloudflare.net: '$spf'" ;;
esac
dkim=$(answers "cf2024-1._domainkey.$PRIMARY" TXT)
case $dkim in
v=DKIM1*) pass "$PRIMARY DKIM (Email Routing)" ;;
*) fail "$PRIMARY DKIM" "no v=DKIM1 record at cf2024-1._domainkey" ;;
esac

# Redirect-only domain: no mail at all.
check "$REDIRECT_ONLY has no MX" "" "$(answers "$REDIRECT_ONLY" MX | joined)"
check "$REDIRECT_ONLY SPF" "v=spf1 -all" "$(answers "$REDIRECT_ONLY" TXT | grep '^v=spf1' | joined)"

# HTTPS behavior (the README's "Verifying" list).
check "https://$PRIMARY/" "200 " "$(http "https://$PRIMARY/")"
check "http://$PRIMARY/ redirects to HTTPS" "301 https://$PRIMARY/" "$(http "http://$PRIMARY/")"
check "https://www.$PRIMARY/" "301 https://$PRIMARY/" "$(http "https://www.$PRIMARY/")"
check "https://$PAGES_HOST/contact/" "301 https://$PRIMARY/contact/" "$(http "https://$PAGES_HOST/contact/")"
check "https://$REDIRECT_ONLY/contact/?q=1" "301 https://$PRIMARY/contact/?q=1" \
	"$(http "https://$REDIRECT_ONLY/contact/?q=1")"
check "https://www.$REDIRECT_ONLY/about/" "301 https://$PRIMARY/about/" "$(http "https://www.$REDIRECT_ONLY/about/")"
check "http://www.$REDIRECT_ONLY/" "301 https://$PRIMARY/" "$(http "http://www.$REDIRECT_ONLY/")"

for host in "$PRIMARY" "$REDIRECT_ONLY"; do
	# s_client exits non-zero at end of input, so don't test its status.
	cert=$(openssl s_client -connect "$host:443" -servername "$host" </dev/null 2>/dev/null |
		openssl x509 2>/dev/null)
	end=$(openssl x509 -noout -enddate <<<"$cert" 2>/dev/null)
	if [ -z "$end" ]; then
		fail "$host certificate" "could not read it"
	elif openssl x509 -noout -checkend $((CERT_DAYS * 86400)) <<<"$cert" >/dev/null; then
		pass "$host certificate valid more than $CERT_DAYS days (${end#notAfter=})"
	else
		fail "$host certificate" "expires within $CERT_DAYS days (${end#notAfter=})"
	fi
done

# GitHub Pages settings. The API needs a token, even for a public repo.
if [ -n "${GITHUB_TOKEN:-}" ]; then
	if pages=$(fetch -H "Authorization: Bearer $GITHUB_TOKEN" "https://api.github.com/repos/$PAGES_REPO/pages"); then
		check "GitHub Pages custom domain" "$PRIMARY" "$(jq -r '.cname' <<<"$pages")"
		check "GitHub Pages Enforce HTTPS" true "$(jq -r '.https_enforced' <<<"$pages")"
	else
		fail "GitHub Pages settings" "API request failed"
	fi
else
	echo "SKIP  GitHub Pages settings (set GITHUB_TOKEN, e.g. GITHUB_TOKEN=\$(gh auth token))"
fi

echo
if [ "$failures" -gt 0 ]; then
	echo "$failures check(s) failed."
	exit 1
fi
echo "All checks passed."

#!/usr/bin/env bash
# Offline policy rules for deps/dnsconfig.js, beyond DNSControl's own
# validation. Run by `make dns-check` (every push, both platforms; no network,
# no token). Reads the IR JSON that `dnscontrol print-ir` writes.
#
# Rules (the reasons are in deps/dnsconfig.js, at the top):
# - no wildcard records
# - records pointing at GitHub Pages are DNS only (proxy off)
# - placeholder addresses (192.0.2.1, 100::) are proxied (proxy on)
# - at most one SPF record per name
# - exactly one DMARC record per domain
#
# Exits 1 and lists every violation if any rule fails.
#
# Usage: deps/check-dns-policy.sh IR_JSON_FILE
set -euo pipefail

ir=${1:?usage: $0 IR_JSON_FILE}

# rdata is in zone-file form: TXT values keep their quotes, CNAME targets end
# with a dot. Proxy metadata is absent when a record doesn't set it, and the
# zones use Cloudflare's default (off).
violations=$(jq -r '
	def proxy: (.meta.cloudflare_proxy // "off");
	def is_pages:
		(.type == "CNAME" and (.rdata | test("\\.github\\.io\\.?$")))
		or (.type == "A" and (.rdata | test("^185\\.199\\.(108|109|110|111)\\.153$")))
		or (.type == "AAAA" and (.rdata | test("^2606:50c0:800[0-3]::153$")));
	def is_placeholder:
		(.type == "A" and .rdata == "192.0.2.1") or (.type == "AAAA" and .rdata == "100::");
	def is_txt(re): .type == "TXT" and (.rdata | test("^\"?" + re));

	.domains[] | .name as $d | (.records // []) as $recs |
	(
		($recs[] | select(.name | test("(^|\\.)\\*(\\.|$)"))
			| "\($d): wildcard record \(.type) \(.name) (allows subdomain takeover)"),
		($recs[] | select(is_pages and proxy != "off")
			| "\($d): \(.type) \(.name) -> \(.rdata) points at GitHub Pages but is proxied; use CF_PROXY_OFF"),
		($recs[] | select(is_placeholder and proxy != "on")
			| "\($d): \(.type) \(.name) -> \(.rdata) is a placeholder but not proxied; use CF_PROXY_ON"),
		([$recs[] | select(is_txt("v=spf1( |\"|$)"))] | group_by(.name)[] | select(length > 1)
			| "\($d): \(length) SPF records at \(.[0].name); merge them into one"),
		([$recs[] | select(.name == "_dmarc" and is_txt("v=DMARC1;"))] | select(length != 1)
			| "\($d): needs exactly one DMARC record at _dmarc (found \(length))")
	)
' "$ir")

if [ -n "$violations" ]; then
	echo "DNS policy violations in deps/dnsconfig.js:"
	sed 's/^/  - /' <<<"$violations"
	exit 1
fi
echo "DNS policy: no violations."

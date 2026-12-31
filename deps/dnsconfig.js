// DNS for both domains, hosted on Cloudflare (free plan). This file is the
// source of truth: `make dns-preview` fails if the live zones differ from it.
//
// Make targets (see the Makefile, "DNS"):
//   make dns-check    offline: DNSControl validation plus the policy rules
//                     below (deps/check-dns-policy.sh). Runs on every push;
//                     needs no token.
//   make dns-preview  compare with the live zones; fails on any difference.
//   make dns-probe    outside-in checks the Cloudflare API can't see:
//                     registry delegation and expiry, DNSSEC, Email Routing
//                     records, HTTPS and redirects (deps/probe-dns.sh).
//   make dns-import   export the live zones to bin/live-zones.js, to compare
//                     by hand.
//   make dns-push     apply this file to Cloudflare. Local only, never in CI.
//
// To change a record: edit this file, run `make dns-check` and
// `make dns-preview`, read the planned changes, then run `make dns-push`.
// Edits made in the dashboard instead show up as drift in the daily DNS
// workflow (.github/workflows/dns.yml).
//
// Not managed here:
// - Registrar settings (Namecheap): nameservers, the DNSSEC DS record, the
//   registrar lock, auto-renew. `make dns-probe` checks them through the .com
//   registry's RDAP service.
// - Cloudflare Email Routing's MX (route{1,2,3}.mx.cloudflare.net) and DKIM
//   (`cf2024-1._domainkey`) records on jonathangoldfarb.com. Cloudflare locks
//   them and DNSControl skips locked records; `make dns-probe` checks them.
//   Email Routing's SPF record isn't locked, so it is declared below.
// - DNSSEC signing (Cloudflare DNS → Settings). `make dns-probe` checks that
//   answers validate.
//
// Rules this file must follow (`make dns-check` enforces them):
// - No wildcard records. GitHub warns they allow domain takeovers, even on a
//   verified domain. Add each subdomain explicitly.
// - Records pointing at GitHub Pages are DNS only (proxy off), so GitHub can
//   reach the site directly to issue its certificate.
// - Placeholder addresses on redirect-only names are proxied (proxy on);
//   otherwise visitors would be sent to an address that goes nowhere.
// - At most one SPF record per name; two SPF records invalidate each other.
// - Every domain has a DMARC record.

// TTL 1 is Cloudflare's "Auto" (resolvers see 300). Without it DNSControl
// would set 300 explicitly, and every DNS-only record would show as drift.
// manage_single_redirects lets DNSControl read and compare Redirect Rules
// (CF_SINGLE_REDIRECT); it also treats rules not listed here as drift.
DEFAULTS(
  REGISTRAR(),
  SERVICE("cloudflare", ALL_NS, { manage_single_redirects: true }),
  DefaultTTL(1)
);

// GitHub Pages addresses, from GitHub's "Managing a custom domain for your
// GitHub Pages site" page (confirmed 2026-12-30). The `pages` key of
// https://api.github.com/meta also lists two legacy addresses,
// 192.30.252.153 and 192.30.252.154, which the docs no longer recommend;
// don't use them. `make dns-probe` checks the live answers against that list.
//
// GitHub also documents an ALIAS record as an alternative. Cloudflare's
// equivalent is a flattened `CNAME @`. We use explicit A/AAAA records because
// GitHub documents them first and its DNS check accepts them cleanly. Use one
// approach, never both: a CNAME can't share a name with other records.
var GITHUB_PAGES_A = [
  "185.199.108.153",
  "185.199.109.153",
  "185.199.110.153",
  "185.199.111.153",
];
var GITHUB_PAGES_AAAA = [
  "2606:50c0:8000::153",
  "2606:50c0:8001::153",
  "2606:50c0:8002::153",
  "2606:50c0:8003::153",
];

// Primary domain, served by GitHub Pages (custom domain set in the
// jgoldfar.github.io repo's Settings → Pages; there is no CNAME file).
D("jonathangoldfarb.com",
  GITHUB_PAGES_A.map(function (ip) { return A("@", ip, CF_PROXY_OFF); }),
  GITHUB_PAGES_AAAA.map(function (ip) { return AAAA("@", ip, CF_PROXY_OFF); }),
  // GitHub redirects www to the apex.
  CNAME("www", "jgoldfar.github.io.", CF_PROXY_OFF),

  // Proves to GitHub that this account owns the domain, so no other account
  // can claim it (or its immediate subdomains) for a Pages site. From GitHub
  // profile → Settings → Pages → Verified domains.
  TXT("_github-pages-challenge-jgoldfar", "bd5b10b84aee3fe566d9944720a350"),
  // Google Search Console domain property. Records of one type at one name
  // form a single set that should share a TTL (RFC 2181), so give this and
  // the SPF record below the same TTL (Auto); `make dns-check` warns if they
  // differ.
  TXT("@", "google-site-verification=nUaCGR2KGhN953B7RB0_fDImdc4JhkiCiPHKBaa4Z_M"),

  // Mail: hello@ forwards to Gmail through Cloudflare Email Routing (its
  // locked MX and DKIM records are listed at the top of this file).
  // Email Routing's SPF record. A sending provider is added by merging its
  // `include:` into this one record; two SPF records invalidate each other.
  TXT("@", "v=spf1 include:_spf.mx.cloudflare.net ~all"),
  // Nothing sends as this domain yet, so DMARC rejects everything claiming
  // to be from it. Before adding a sending provider, relax this to p=none,
  // then tighten it again once reports are clean (README, "Email"). rua
  // sends aggregate reports to Cloudflare DMARC Management.
  TXT("_dmarc", "v=DMARC1; p=reject; rua=mailto:8f67ddb4c44645719c853f76dcb1f33f@dmarc-reports.cloudflare.net;")
);

// Redirect-only domain: Cloudflare answers every request with a 301 to the
// same path on the primary domain. The addresses are documentation-only
// placeholders that are never contacted; they exist so the names resolve to
// Cloudflare's proxy. Cloudflare's free certificate covers @ and www.
D("jgoldfar.com",
  A("@", "192.0.2.1", CF_PROXY_ON),
  AAAA("@", "100::", CF_PROXY_ON),
  A("www", "192.0.2.1", CF_PROXY_ON),

  // Rules → Redirect Rules. Matched to the dashboard rule by name: if
  // `make dns-preview` plans to delete one rule and create another, the
  // names differ; make them match instead of pushing. "Preserve query
  // string" stays as set on the existing rule.
  CF_SINGLE_REDIRECT(
    "Redirect to jonathangoldfarb.com",
    301,
    '(http.host eq "jgoldfar.com") or (http.host eq "www.jgoldfar.com")',
    'concat("https://jonathangoldfarb.com", http.request.uri.path)'
  ),

  // Google Search Console domain property (same TTL as the SPF record below).
  TXT("@", "google-site-verification=xEapytRUj0h23U3vxOLkEQqaGgJuLlDMZayWAlhqJMQ"),

  // This domain sends and receives no mail: say so, so nobody can spoof it.
  // Never add these to a domain that uses email.
  TXT("@", "v=spf1 -all"),
  TXT("_dmarc", "v=DMARC1; p=reject; rua=mailto:544230d96143429581d77262b01f05d6@dmarc-reports.cloudflare.net")
);

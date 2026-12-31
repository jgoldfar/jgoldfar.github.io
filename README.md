## Personal Website Generator for Jonathan Goldfarb

* v2026.12.21

Generated using [Hugo](http://gohugo.io/), orchestrated using Github Actions on a Unix-like platform with `make`, `curl`, and `git`.

My website is at [jonathangoldfarb.com](https://jonathangoldfarb.com/), hosted by GitHub Pages.

### Usage

First, clone this repository somewhere; to install all of the remotely generated sources, run
```sh
make img-deps
```

For the most part, the build is "vanilla" Hugo, so a standard Hugo integration works without modification for this content.
The theme, `themes/vzero`, is a vendored and customized version of the [universal theme](//github.com/devcows/hugo-universal-theme), with all due credit to the creator.
Support their work!

As documented in the CI file [`bitbucket-pipelines.yml`](./bitbucket-pipelines.yml) or the [`.github`](./.github) workflow, it is enough to run `hugo --minify`, equivalent to `make generate-min`, to generate the static pages.

### Hosting and Domains

The site runs on three services, each with one job:

| Service | Job | Where the setting lives |
|---|---|---|
| Namecheap | Registrar: owns and renews the domain names | Namecheap dashboard |
| Cloudflare (free plan) | DNS for both domains, and the redirect rule for `jgoldfar.com` | [`deps/dnsconfig.js`](deps/dnsconfig.js), applied with `make dns-push`; zone settings (DNSSEC, Email Routing) in the Cloudflare dashboard |
| GitHub Pages | Hosting, plus the HTTPS certificate for `jonathangoldfarb.com` | Repo Settings → Pages; deploys via [`.github/workflows/gh-pages.yml`](.github/workflows/gh-pages.yml) |

Domains:

- `jonathangoldfarb.com` is the primary domain and is served by GitHub Pages.
  `www.jonathangoldfarb.com` and `jgoldfar.github.io` redirect to it (GitHub
  does both).
- `jgoldfar.com` and `www.jgoldfar.com` are redirect-only. A Cloudflare rule
  sends them to the same path on the primary domain.

Both names were registered at Namecheap on 2026-12-30 for one year.

#### DNS as code

The DNS records and the redirect rule are declared in
[`deps/dnsconfig.js`](deps/dnsconfig.js) and applied with
[DNSControl](https://docs.dnscontrol.org/). Change them there, not in the
Cloudflare dashboard. The file's header explains the workflow, and the
Makefile's "DNS" section explains the API tokens. `make help` lists the
`dns-*` targets.

[`.github/workflows/dns.yml`](.github/workflows/dns.yml) runs `make dns-check`
on every push. Daily, it runs `make dns-preview`, which fails if the live
zones differ from the file, and `make dns-probe`, which checks the registry,
DNSSEC, mail records, HTTPS, and redirects from outside. It never changes DNS.

#### Files that name the domain

Change all of these together when the primary domain changes:

- `hugo.toml`: `baseURL`. The build uses it for canonical, RSS, and sharing URLs.
- `deps/check-output.sh`: the self-domain allowlist in the third-party
  resource check. `make check` fails if it doesn't match `baseURL`.
- `.github/workflows/gh-pages.yml`: the deploy job's display name.
- `deps/dnsconfig.js` and `deps/probe-dns.sh` (`PRIMARY`, and the expected
  redirect targets).
- This README.
- In `../curriculum-vitae`:
  - `\resumewebsite` in `preamble.tex` (the header on every resume track)
  - `objective.tex`
  - `founder-bio.md`

  After changing these, rebuild the resumes, check that page counts haven't
  changed, and copy the PDF to `static/Jonathan-Goldfarb-Resume.pdf`.

There is no `CNAME` file. GitHub ignores it for Actions deployments; the
custom domain is set in the repo's Pages settings.

#### Setting up a primary domain on GitHub Pages

1. **Register** the name. At checkout, compare the renewal price with the
   first-year price (a 2-year quote minus a 1-year quote gives the renewal
   price). Decline hosting, email, and SSL add-ons. Confirm WHOIS privacy is
   on, and turn on 2FA, the registrar lock, and auto-renew.
2. **Move DNS to Cloudflare.** Add the domain to Cloudflare (free plan), then
   set the two nameservers it gives you in Namecheap → Domain → Nameservers →
   Custom DNS.

   Cloudflare copies the registrar's existing records when you add the
   domain: Namecheap's parking A record at `@` (for example
   `162.255.119.143`), the parking CNAME at `www`, and any email-forwarding
   MX and SPF records (`registrar-servers.com`). Leave them: `make dns-push`
   in step 4 deletes every record `deps/dnsconfig.js` doesn't declare.
   (`make dns-import` shows what Cloudflare copied.) A leftover parking record
   splits traffic between the parking page and the site, and it can block the
   certificate.
3. **Verify the domain with GitHub** so no other account can claim it on
   Pages:
   - In your GitHub profile, open Settings → Pages → Add a domain.
   - Add the TXT record it shows (`_github-pages-challenge-jgoldfar`) as a
     `TXT()` line in the domain's block in `deps/dnsconfig.js`, then run
     `make dns-push` and click Verify.

   Verification also covers the domain's immediate subdomains.
4. **Add the Pages records** by copying the `jonathangoldfarb.com` block in
   `deps/dnsconfig.js`. Its comments cover where the addresses come from,
   why the proxy stays off, why A/AAAA records are used rather than a
   flattened CNAME, and why there is no wildcard. Add the new domain to
   `DNS_ZONES` in the Makefile and to `deps/probe-dns.sh`, then run
   `make dns-preview` and `make dns-push`.
5. **Set the custom domain** in Repo Settings → Pages → Custom domain. Wait
   for the DNS check and the certificate (usually minutes, up to a day), then
   tick **Enforce HTTPS**.
6. **Push the domain change** (see *Files that name the domain*) only after
   step 5 serves over HTTPS. Pushing earlier points canonical URLs at a
   domain that doesn't work yet.

#### Setting up a redirect-only domain

1. Register it and move its DNS to Cloudflare, as in steps 1–2 above.
2. Copy the `jgoldfar.com` block in `deps/dnsconfig.js`. It has the
   proxied placeholder records, the redirect rule (`CF_SINGLE_REDIRECT`),
   and the no-mail SPF and DMARC records. Run `make dns-preview` and
   `make dns-push`.
3. In Rules → Redirect Rules, open the new rule and tick **Preserve query
   string**. DNSControl creates the rule but doesn't set this option. Then
   run `make dns-probe`; it checks that the query string is kept.

   Cloudflare's free certificate covers the domain and `www`, so
   `https://jgoldfar.com` redirects without a certificate warning.

#### Hardening (both domains)

- **Email spoofing, for a domain with no email:** publish records saying it
  sends no mail, as the `jgoldfar.com` block in `deps/dnsconfig.js` does.
  **Don't add these to a domain you use for email**; they cause receiving
  servers to reject your own messages.
- **A domain with email:** remove Namecheap's MX and SPF records (unless
  Namecheap is the email provider), then add the provider's:
  - MX
  - one SPF TXT (merge if more than one service sends mail; two SPF records
    invalidate each other)
  - DKIM (`<selector>._domainkey`)
  - DMARC, starting at `v=DMARC1; p=none;` and tightening to `quarantine` or
    `reject` once the reports look clean

  Set mail records to DNS only. Mail records are separate from the web
  records, so the `jgoldfar.com` redirect rule doesn't affect email.
- **DNSSEC:** turn it on in Cloudflare (DNS → Settings), then paste the DS
  record it shows into Namecheap → Advanced DNS → DNSSEC. If you move DNS away
  from Cloudflare, remove the DS record at the registrar first, or the domain
  stops resolving.

#### Email (`jonathangoldfarb.com`)

Plan: forward mail now, add sending later.

1. **Forwarding (Cloudflare Email Routing, free):**
   - Remove Namecheap's MX and SPF records.
   - Enable Email → Email Routing. It adds its own MX records, SPF
     (`include:_spf.mx.cloudflare.net`), and DKIM.
   - Verify the Gmail destination address.
   - Add a rule per address. Don't use a catch-all; it forwards spam sent to
     any made-up address.
   - Declare DMARC `v=DMARC1; p=reject;` in `deps/dnsconfig.js`. Nothing
     sends as the domain yet, and forwarded mail keeps the original sender's
     domain, so this blocks only spoofing. Declare Email Routing's SPF
     record there too. Its MX and DKIM records are locked, so they stay out
     of `deps/dnsconfig.js`; `make dns-probe` checks them.
2. **Sending, when it's added:**
   - **First, relax DMARC to `p=none`** in `deps/dnsconfig.js`.
   - A sending provider's SPF, DKIM, or MX changes `make dns-probe`'s
     expected mail records; update them in `deps/probe-dns.sh`.
   - Then either replace routing with a full provider (its MX, SPF, DKIM), or
     keep routing and add a sending-only provider. For the second option,
     merge one SPF record (`include:_spf.mx.cloudflare.net include:<provider>`)
     and add the provider's DKIM.
   - Gmail's own SMTP server can't send as the domain: its DKIM signature is
     for gmail.com, so DMARC fails.
   - Tighten DMARC again once reports look clean.

`jgoldfar.com` has no email and uses the spoofing-block records.

Live since 2026-12-30: `hello@jonathangoldfarb.com` forwards to Gmail.

**If mail doesn't arrive:**
- Test from an account other than the Gmail destination. Gmail hides
  forwarded copies of mail you sent yourself.
- Check Email → Email Routing → Activity log; it can lag a few minutes.
- A bounce reading `550 5.1.1 Address does not exist.` followed by a short
  ID comes from Cloudflare: no **active** rule matches the address. Rules and
  the catch-all each have their own on/off switch and can be created
  disabled. Also check that you're in the right domain in the dashboard and
  that the destination shows *Verified*.
- SPF and DMARC don't affect receiving. If the MX records resolve, look at
  the routing rules first.

#### Verifying

`make dns-probe` checks the site, the redirects, certificates, mail records,
DNSSEC, and the registry's nameservers and expiry date. The DNS workflow
also runs it daily. Set `GITHUB_TOKEN` (for example
`GITHUB_TOKEN=$(gh auth token) make dns-probe`) to include the Pages
settings.

After a domain change, also update:

- the website field on LinkedIn
- Google Search Console (add a Domain property, verified by a DNS TXT record)
- the GA4 web stream URL
- Formspree's allowed domains, if restricted

#### Adding another site

- **Another repo under the same domain:** a GitHub Pages project site in any
  `jgoldfar` repo is served at `jonathangoldfarb.com/<repo>/` automatically.
  Set that site's base URL to the subpath. It needs no DNS changes.
- **A subdomain** (for example `logo.jonathangoldfarb.com`): add
  `CNAME("logo", "jgoldfar.github.io.", CF_PROXY_OFF)` to `deps/dnsconfig.js`
  and run `make dns-push`, then set the
  custom domain in that repo's Settings → Pages. The verification from step 3
  already covers it.
- **A new domain:** follow *Setting up a primary domain* from step 1.

#### Renewals and registrar transfers

- The names renew at Namecheap's renewal price, which is usually higher than
  the first-year price. Wholesale `.com` prices also rise over time.
- Before each renewal, compare with Cloudflare Registrar, which sells at cost
  and requires Cloudflare DNS (already the case here).
- A transfer is allowed once the domain is more than 60 days past
  registration and before it expires. Start it a few weeks early:
  1. Unlock the domain at Namecheap.
  2. Get the auth (EPP) code.
  3. Start the transfer at the new registrar.
- A `.com` transfer adds a year at the new registrar's price and keeps the
  time already paid for. DNS stays on Cloudflare throughout, so the site
  doesn't go down.

### Other Useful Commands

To make more significant changes to the pages, it is recommended to run `hugo` as a server, using

    make serve

To generate a new page (in particular, to automatically set the date) run

    make new FileName=...

For example, to make a new blog post with the title `230203ImplicitFunctionTheoremApplications`, run

    make new FileName=posts/230203ImplicitFunctionTheoremApplications

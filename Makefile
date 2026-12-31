# We start by defining the path to this Makefile by parsing MAKEFILE_LIST.
# This allows referring to dependencies in a precise way
THIS_MAKEFILE_PATH:=$(abspath $(lastword $(MAKEFILE_LIST)))
LOCAL_BASE_PATH:=$(patsubst %/,%,$(dir $(THIS_MAKEFILE_PATH)))

# Print usage message (this must be first to avoid running something else when running
# `make` with no arguments on non-compliant Make variants)
usage:
	@echo "Usage: make [target] [VAR=VALUE...]"
	@echo "This Makefile defines automations and processes for my personal website."
	@echo "For detailed documentation, look to the Makefile."
	@echo ""
	@echo "Targets:"
	@$(MAKE) help 2>/dev/null
	@echo ""
	@echo "We benefit from make's UX, so we can run e.g."
	@echo "- make -k ..."
	@echo " to allow installation failures. Run as"
	@echo "- make --silent ..."
	@echo "to reduce the build verbosity, etc."
	@echo "See make --help or man make for more details"
# PHONY targets aren't considered to depend on anything, so they will always be generated.
# or run.
.PHONY: usage
# Set usage message to run when the user enters `make`
.DEFAULT_GOAL:=usage

## Autogenerate Help Info
# Borrowed from https://marmelab.com/blog/2016/02/29/auto-documented-makefile.html
# Any target with two comment symbols is listed.
.PHONY: help
help: ## Display this help section
	@awk 'BEGIN {FS = ":.*?## "} /^[a-zA-Z0-9_-]+:.*?## / {printf "\033[36m%-38s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)


SHELL:=/bin/bash
UNAME:=$(shell uname -s)
HUGO:=bin/hugo
# After changing HUGO_VERSION, run `make clean` locally: bin/hugo is not
# rebuilt just because this number changed. (CI always starts fresh.)
HUGO_VERSION:=0.171.2

# Since v0.170 there is a single Hugo edition (the separate "extended" build
# is gone), so both branches below install the standard one.
ifeq (${UNAME},Darwin)
$(HUGO):
	GOBIN=${LOCAL_BASE_PATH}/bin go install github.com/gohugoio/hugo@v$(HUGO_VERSION)
.PRECIOUS: ${HUGO}
endif
ifeq (${UNAME},Linux)
# Used by both CI systems (GitHub Actions, Bitbucket Pipelines).
# https://gohugo.io/installation/linux/#prebuilt-binaries
HUGO_RELEASE_URL:=https://github.com/gohugoio/hugo/releases/download/v${HUGO_VERSION}
HUGO_TARBALL:=hugo_${HUGO_VERSION}_linux-amd64.tar.gz
HUGO_CHECKSUMS:=hugo_${HUGO_VERSION}_checksums.txt

# Verify the tarball against the release's published SHA-256 checksums before
# anything is extracted, so a corrupted or tampered download fails the build
# instead of producing the deployed site. grep selects exactly our tarball's
# line; if it is absent, sha256sum gets no input and fails, too.
# The tarball is removed on mismatch so a re-run downloads it again.
bin/${HUGO_TARBALL}:
	mkdir -p $(dir $@)
	curl -fsSL ${HUGO_RELEASE_URL}/${HUGO_TARBALL} -o $@
	curl -fsSL ${HUGO_RELEASE_URL}/${HUGO_CHECKSUMS} -o bin/${HUGO_CHECKSUMS}
	cd bin && grep ' ${HUGO_TARBALL}$$' ${HUGO_CHECKSUMS} | sha256sum --check - \
		|| { $(RM) ${HUGO_TARBALL}; exit 1; }
.PRECIOUS: bin/${HUGO_TARBALL}

# Order-only prerequisite: tar preserves the binary's (older) mtime, which
# would otherwise make bin/hugo look out of date on every run.
$(HUGO): | bin/${HUGO_TARBALL}
	cd bin && tar xzf ${HUGO_TARBALL}
.PRECIOUS: ${HUGO}
endif

### htmltest: link/image checker for the built site (see `make check`)
# https://github.com/wjdp/htmltest. Installed the same way as Hugo: built
# with Go on macOS; on Linux (CI), a checksum-verified release binary.
HTMLTEST:=bin/htmltest
HTMLTEST_VERSION:=0.17.0
ifeq (${UNAME},Darwin)
$(HTMLTEST):
	GOBIN=${LOCAL_BASE_PATH}/bin go install github.com/wjdp/htmltest@v$(HTMLTEST_VERSION)
.PRECIOUS: ${HTMLTEST}
endif
ifeq (${UNAME},Linux)
HTMLTEST_RELEASE_URL:=https://github.com/wjdp/htmltest/releases/download/v${HTMLTEST_VERSION}
HTMLTEST_TARBALL:=htmltest_${HTMLTEST_VERSION}_linux_amd64.tar.gz
HTMLTEST_CHECKSUMS:=htmltest_${HTMLTEST_VERSION}_checksums.txt

# Same verification as the Hugo tarball above.
bin/${HTMLTEST_TARBALL}:
	mkdir -p $(dir $@)
	curl -fsSL ${HTMLTEST_RELEASE_URL}/${HTMLTEST_TARBALL} -o $@
	curl -fsSL ${HTMLTEST_RELEASE_URL}/${HTMLTEST_CHECKSUMS} -o bin/${HTMLTEST_CHECKSUMS}
	cd bin && grep ' ${HTMLTEST_TARBALL}$$' ${HTMLTEST_CHECKSUMS} | sha256sum --check - \
		|| { $(RM) ${HTMLTEST_TARBALL}; exit 1; }
.PRECIOUS: bin/${HTMLTEST_TARBALL}

# Extract only the binary: the tarball's README.md would overwrite Hugo's.
$(HTMLTEST): | bin/${HTMLTEST_TARBALL}
	cd bin && tar xzf ${HTMLTEST_TARBALL} htmltest
.PRECIOUS: ${HTMLTEST}
endif

### DNSControl: DNS as code (see "DNS" below and deps/dnsconfig.js)
# https://github.com/DNSControl/dnscontrol. A checksum-verified release
# binary on both platforms (the macOS build is universal), unlike Hugo and
# htmltest: its Go module needs a newer Go than a typical local install.
DNSCONTROL:=bin/dnscontrol
DNSCONTROL_VERSION:=5.13.0
DNSCONTROL_RELEASE_URL:=https://github.com/DNSControl/dnscontrol/releases/download/v${DNSCONTROL_VERSION}
DNSCONTROL_CHECKSUMS:=dnscontrol_${DNSCONTROL_VERSION}_checksums.txt
ifeq (${UNAME},Darwin)
DNSCONTROL_TARBALL:=dnscontrol_${DNSCONTROL_VERSION}_darwin_all.tar.gz
SHA256SUM:=shasum -a 256
endif
ifeq (${UNAME},Linux)
DNSCONTROL_TARBALL:=dnscontrol_${DNSCONTROL_VERSION}_linux_amd64.tar.gz
SHA256SUM:=sha256sum
endif

# Same verification as the Hugo tarball above. The release's checksum file
# is named checksums.txt; it is saved under a versioned name.
bin/${DNSCONTROL_TARBALL}:
	mkdir -p $(dir $@)
	curl -fsSL ${DNSCONTROL_RELEASE_URL}/${DNSCONTROL_TARBALL} -o $@
	curl -fsSL ${DNSCONTROL_RELEASE_URL}/checksums.txt -o bin/${DNSCONTROL_CHECKSUMS}
	cd bin && grep ' ${DNSCONTROL_TARBALL}$$' ${DNSCONTROL_CHECKSUMS} | $(SHA256SUM) --check - \
		|| { $(RM) ${DNSCONTROL_TARBALL}; exit 1; }
.PRECIOUS: bin/${DNSCONTROL_TARBALL}

# Extract only the binary, as for htmltest.
$(DNSCONTROL): | bin/${DNSCONTROL_TARBALL}
	cd bin && tar xzf ${DNSCONTROL_TARBALL} dnscontrol
.PRECIOUS: ${DNSCONTROL}

.PHONY: hugo-env
hugo-env: $(HUGO)
	$(HUGO) --help
	$(HUGO) version
	$(HUGO) env

### CV/Resume
# The resume linked from the site is static/Jonathan-Goldfarb-Resume.pdf,
# updated by hand. The file name is what recruiters see once it's saved,
# forwarded, or uploaded. Keep the PDF's own Title metadata generic too:
# browsers show it in the tab.
#
# Unused, kept for possible reuse: convert CV .bib files placed by hand in
# $(CVPath) into data/cv/*.json. Nothing in content/ or the theme reads
# data/cv today.
CVPath:=static/cv
CVBibFiles:=cont-talks.bib inv-talks.bib posters.bib pubs.bib

# Download bibtex 2 bibjson converter from github repo
deps/bib2json.py:
	curl -L "https://raw.githubusercontent.com/jgoldfar/bibserver/jgoldfar-bibtexparser-23-support/parserscrapers_plugins/bibtex.py" -o $@
	chmod a+x $@
.PHONY: deps/bib2json.py

# Convert bibfile into bibJSON files
data/cv/%.json: $(CVPath)/%.bib deps/bib2json.py
	mkdir -p $(dir $@)
	cat $< | deps/bib2json.py > $@
	-cp $@ $(subst -,,$@)

cv-bibjson-datafiles: $(addprefix data/cv/,$(CVBibFiles:.bib=.json)) ## Generate JSON files from CV bibliography
.PHONY: cv-bibjson-datafiles

## Hugo Generation
HUGOFILE:=hugo.toml

serve: $(HUGOFILE) $(HUGO) ## Serve page for local development
	$(HUGO) server --disableFastRender
.PHONY: serve

new: $(HUGOFILE) $(HUGO) ## Make a new post (not super useful, just trying out Hugo)
ifeq ($(FileName),)
	@echo "Usage: make new FileName=..."
	@echo "i.e. make new FileName=blog/newBlogPost.md"
else # FileName set
ifeq ($(basename $(FileName)),$(FileName))
	$(HUGO) new $(FileName).md
else # Already has an extension
	$(HUGO) new $(FileName)
endif # Switch on existence of extension
endif # Switch on definition of FileName
.PHONY: new

### Images
# Editable sources are deps/logo-pacifico.svg, deps/favicon-master.svg, and
# deps/linkedin-featured.svg; their text is live <text> in Pacifico (font
# file and licence: deps/Pacifico.zip) and Helvetica Neue (macOS system
# font). SVGs don't embed fonts: Inkscape asks the system for each font by
# name and, if it isn't installed, silently substitutes a default
# sans-serif. So after editing a source, run `make outline-svgs` on a Mac
# with both fonts installed: it converts the text to shapes ("outlines"),
# and every image below is built from those outlined copies, which look the
# same on any machine (including CI, which has neither font).
#
# The outlined copies are committed. They deliberately have no Make rule,
# so `make -B img-deps` (Bitbucket) re-rasterizes them but never tries to
# re-outline without the fonts.

# Font families the sources use, and source -> outlined-copy pairs.
OUTLINE_FONTS:=Pacifico,Helvetica Neue
OUTLINE_SVGS:=													\
deps/logo-pacifico.svg=static/img/logo.svg						\
deps/favicon-master.svg=deps/favicon-master.outlined.svg		\
deps/linkedin-featured.svg=deps/linkedin-featured.outlined.svg

outline-svgs: ## Convert text in the deps/*.svg image sources to outlines (Mac with Inkscape, fontconfig, and the fonts installed)
	@fonts="$(OUTLINE_FONTS)"; IFS=,; for font in $$fonts; do			\
		fc-list -q "$$font" || {										\
			echo "outline-svgs: font '$$font' is not installed; Inkscape would substitute another." >&2; \
			echo "  Pacifico: open deps/Pacifico.zip and install Pacifico-Regular.ttf (Font Book)." >&2; \
			exit 1; };												\
	done
	@# Output goes to a temporary file, renamed only if Inkscape exits
	@# cleanly, so an interrupted run never leaves a half-written copy.
	@# Inkscape has hung on exit after warning "More than 32 iteration while
	@# updating document" (flowed text in a source; fix with Text > Unflow).
	@for pair in $(OUTLINE_SVGS); do									\
		src=$${pair%%=*}; dst=$${pair#*=}; tmp=$${dst%.svg}.tmp.svg;		\
		echo "outlining $$src -> $$dst ...";							\
		inkscape --export-text-to-path --export-plain-svg --export-filename="$$tmp" "$$src" \
			&& mv "$$tmp" "$$dst" || { $(RM) "$$tmp"; exit 1; };		\
	done
	@$(MAKE) --no-print-directory check-img-sources
	@echo "Now run 'make img-deps' and check the PNGs by eye before committing."
.PHONY: outline-svgs

# The SVGs images are rasterized from (and the published logo) must have no
# live text left, or the output depends on which fonts the machine has.
IMG_SOURCES:=static/img/logo.svg deps/favicon-master.outlined.svg deps/linkedin-featured.outlined.svg static/img/clients/nike.svg static/img/clients/curi.svg
check-img-sources: ## Fail if an SVG that images are built from still contains live text
	@for f in $(IMG_SOURCES); do										\
		[ -f "$$f" ] || { echo "check-img-sources: $$f is missing (run 'make outline-svgs')" >&2; exit 1; }; \
		! grep -q '<text' "$$f" || { echo "check-img-sources: $$f has live text (run 'make outline-svgs')" >&2; exit 1; }; \
	done
.PHONY: check-img-sources

# ImageMagick 7 (Homebrew) names its tool `magick`; its `convert` still
# works but prints a deprecation warning. ImageMagick 6 (some Linux
# distributions) has only `convert` and `identify`. Use whichever exists.
ifneq ($(shell command -v magick 2>/dev/null),)
MAGICK_CONVERT:=magick
MAGICK_IDENTIFY:=magick identify
else
MAGICK_CONVERT:=convert
MAGICK_IDENTIFY:=identify
endif

# Sizes for icon file. Browsers use 16-48px from favicon.ico; larger icons
# come from apple-touch-icon.png, so omitting them keeps the .ico small.
icoSizes:=16 32 48
static/img/favicon.ico: deps/favicon-master.outlined.svg
	$(foreach _icoSize,$(icoSizes),inkscape -w $(_icoSize) -h $(_icoSize) -o static/img/favicon-$(_icoSize).png $<;)
	$(MAGICK_CONVERT) $(addsuffix .png,$(addprefix static/img/favicon-,$(icoSizes))) $@
	$(MAGICK_IDENTIFY) $@ || echo 'Failed to identify.'
	$(RM) $(addsuffix .png,$(addprefix static/img/favicon-,$(icoSizes)))
.SECONDARY: static/img/favicon.ico

static/img/apple-touch-icon.png: deps/favicon-master.outlined.svg
	inkscape -w 180 -h 180 -o $@ $<
.SECONDARY: static/img/apple-touch-icon.png

static/img/sharing-default.png: deps/linkedin-featured.outlined.svg
	inkscape -w 1200 -h 630 -o $@ $<

# The header logo is static/img/logo.svg itself (made by outline-svgs):
# an SVG is sharp at every screen density, so no PNG sizes are needed.

# List of images to create under static/img
IMG_CONVERT:=									\
sharing-default.png								\
apple-touch-icon.png							\
favicon.ico

# Client logos rasterized from their SVG sources. These are ordinary file
# targets (not .PHONY), so they are only regenerated when the SVG changes.
IMG_CLIENTS:=nike.png curi.png
static/img/clients/nike.png: static/img/clients/nike.svg
	inkscape -w 420 -h 150 -o $@ $<

static/img/clients/curi.png: static/img/clients/curi.svg
	inkscape -w 300 -h 108 -o $@ $<

# The generated PNGs are committed, so a plain Hugo build (e.g. GitHub
# Actions' generate-min) does not need Inkscape. Bitbucket runs
# `make -B img-deps` to check the sources still rasterize: -B forces the
# rebuild, which Make would otherwise skip because a fresh checkout leaves
# the committed PNGs as new as their sources.
img-deps: check-img-sources $(addprefix static/img/,${IMG_CONVERT}) $(addprefix static/img/clients/,${IMG_CLIENTS}) ## Regenerate rasterized images from SVG sources (needs inkscape, imagemagick)
.PHONY: img-deps

### Generate site
generate-debug: $(HUGO) $(HUGOFILE) img-deps ## Generate website in debug mode
	$(HUGO)										\
		--minify								\
		--templateMetrics						\
		--templateMetricsHints					\
		--printUnusedTemplates					\
		--printMemoryUsage						\
		--printPathWarnings
.PHONY: generate-debug

# The deployable build: both CI systems run this. --panicOnWarning turns
# Hugo warnings (deprecations, broken refs) into build failures.
generate-min: $(HUGO) $(HUGOFILE) ## Generate the deployable site into public/
	$(HUGO)										\
		--minify								\
		--panicOnWarning
.PHONY: generate-min

# Deployment is handled by CI, not make: GitHub Actions publishes to GitHub
# Pages (.github/workflows/gh-pages.yml); Bitbucket Pipelines is the fallback
# build (bitbucket-pipelines.yml).

# Removes build outputs and the downloaded Hugo. Hugo never deletes stale
# files from public/, so run this before a build you intend to inspect.
### TypeScript
# Hugo compiles the theme's TypeScript (themes/vzero/assets/ts/) with its
# built-in esbuild, which strips types without checking them; this checks
# them. Needs Node.js and npm, only for this target (CI runs it in both
# systems); building the site never does. The TypeScript version is pinned,
# with integrity hashes, in themes/vzero/package-lock.json; Dependabot
# proposes updates. `npm ci` installs exactly that, without running package
# install scripts.
THEME_DIR:=themes/vzero
TSC:=$(THEME_DIR)/node_modules/.bin/tsc

$(TSC): $(THEME_DIR)/package.json $(THEME_DIR)/package-lock.json
	npm ci --prefix $(THEME_DIR) --ignore-scripts --no-audit --no-fund
	touch $@

typecheck: $(TSC) ## Type-check the theme's TypeScript (needs Node.js and npm)
	$(TSC) -p $(THEME_DIR)/tsconfig.json
.PHONY: typecheck

# The tests (themes/vzero/test/) are compiled by tsc to plain ES modules and
# run by node itself: no test framework to install. The output directory
# gets its own package.json so node treats the .js files as modules.
TEST_OUT:=$(THEME_DIR)/node_modules/.cache/logo-test
test-build: $(TSC)
	$(RM) -r $(TEST_OUT)
	$(TSC) -p $(THEME_DIR)/tsconfig.test.json
	echo '{"type": "module"}' > $(TEST_OUT)/package.json
.PHONY: test-build

test: test-build ## Run the theme's TypeScript tests (needs Node.js and npm)
	node $(TEST_OUT)/test/logo.test.js
.PHONY: test

# Logo interpreter benchmarks (ROADMAP.md, Phase 4). BENCH=fib runs only the
# benchmarks whose names contain "fib".
bench: test-build ## Time the Logo interpreter (BENCH=name to pick some)
	node $(TEST_OUT)/test/logo.bench.js $(BENCH)
.PHONY: bench

# The performance budget both CIs run (Phase 6). Exact timings on shared
# runners are too noisy to gate on, so it fails only on what noise can't
# cause: a benchmark growing faster than linearly (n to 2n), or running
# over 10x its baseline (test/logo.bench.ts).
bench-budget: test-build ## Check the Logo interpreter's performance budget (growth and a loose ceiling)
	node $(TEST_OUT)/test/logo.bench.js --budget
.PHONY: bench-budget

# Differential testing against real UCBLogo (Phase 6): every transcript case
# from the tests, run under UCBLogo and compared, then a few benchmarks
# timed under both. Needs ucblogo (Debian: apt-get install ucblogo; under
# CI also an Xvfb display, started once by the pipeline). Bitbucket runs it
# report-only; it exits 1 if anything differs from UCBLogo that isn't
# an accepted difference (test/conformance.ts). It also runs the probes in
# test/conformance-probes.logo (questions for UCBLogo, never a failure),
# and leaves report.json plus each differing case's driver (run one by hand
# with `ucblogo c12.lg`) in CONFORMANCE_REPORT, a Bitbucket artifact.
#   make conformance CONFORMANCE_ONLY='fd50|probe:'   (only matching cases; no timing)
UCBLOGO?=ucblogo
CONFORMANCE_REPORT?=$(CURDIR)/conformance-report
conformance: test-build ## Compare the Logo interpreter with real UCBLogo (needs ucblogo)
	LOGO_CORPUS=$(TEST_OUT)/corpus.json node $(TEST_OUT)/test/logo.test.js > /dev/null
	$(RM) -r $(CONFORMANCE_REPORT)
	UCBLOGO="$(UCBLOGO)" CONFORMANCE_REPORT="$(CONFORMANCE_REPORT)" CONFORMANCE_ONLY="$(CONFORMANCE_ONLY)" \
		node $(TEST_OUT)/test/conformance.js $(TEST_OUT)/corpus.json $(THEME_DIR)/test/conformance-probes.logo
.PHONY: conformance

# The same under V8's sampling profiler: one .cpuprofile per run in
# BENCH_PROF (open it in Chrome DevTools' Performance panel, or summarise it
# with deps/cpuprofile-top.pl). Pick a benchmark, e.g. BENCH=templates.
BENCH_PROF:=$(THEME_DIR)/node_modules/.cache/logo-profile
bench-profile: test-build ## Profile Logo benchmarks (BENCH=name) into .cpuprofile files
	$(RM) -r $(BENCH_PROF)
	node --cpu-prof --cpu-prof-dir=$(BENCH_PROF) $(TEST_OUT)/test/logo.bench.js $(BENCH)
	perl deps/cpuprofile-top.pl $(BENCH_PROF)/*.cpuprofile
.PHONY: bench-profile

### Checks on the built site
# Run these after `make generate-min`; they read public/ and don't rebuild it.
#
# Deterministic, so they fail the build (both CI systems, every push):
check: check-output check-links ## Check public/: output regressions and internal links (fails on problems)
.PHONY: check

# Pages/files that must (not) exist, titles and descriptions, forbidden strings.
check-output:
	bash deps/check-output.sh public
.PHONY: check-output

# Internal links, images, and scripts; images must have an alt attribute.
check-links: $(HTMLTEST)
	$(HTMLTEST) --skip-external --conf deps/htmltest.yml
.PHONY: check-links

# Network-dependent, run weekly by GitHub Actions (job weekly-checks):
check-dependencies: $(HTMLTEST) ## Check external CSS/JS/images the pages load (network; fails if any are broken)
	$(HTMLTEST) --conf deps/htmltest-dependencies.yml
.PHONY: check-dependencies

report-external-links: $(HTMLTEST) ## Report broken external links (network; warns, doesn't fail on them)
	$(HTMLTEST) --conf deps/htmltest.yml
.PHONY: report-external-links

report-staleness: ## Report pinned tool versions behind their latest release (network; never fails)
	bash deps/report-staleness.sh $(HUGO_VERSION) $(HTMLTEST_VERSION) $(DNSCONTROL_VERSION)
.PHONY: report-staleness

### DNS
# Both domains' DNS is declared in deps/dnsconfig.js (its header explains the
# workflow). GitHub Actions runs dns-check on every push and dns-drift daily
# (.github/workflows/dns.yml). Bitbucket doesn't: it's the build fallback,
# and one place holds the Cloudflare token.
#
# Targets that talk to Cloudflare need CLOUDFLARE_API_TOKEN in the
# environment (deps/dns-creds.json reads it). Use two tokens, both scoped to
# the two zones (Cloudflare → My Profile → API Tokens → Create Token):
# - read-only, for dns-preview and dns-import, and the DNS workflow's
#   CLOUDFLARE_API_TOKEN secret: Zone → Zone → Read, Zone → DNS → Read,
#   Zone → Single Redirect → Read.
# - edit, for dns-push only, kept out of CI: the same with DNS and Single
#   Redirect set to Edit.
# Pass it for one command without leaving it in your shell history, e.g.
#   read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN && make dns-preview
DNSCONTROL_ARGS:=--config deps/dnsconfig.js
DNSCONTROL_CREDS:=--creds deps/dns-creds.json
DNS_ZONES:=jonathangoldfarb.com jgoldfar.com

define require-cloudflare-token
	@test -n "$${CLOUDFLARE_API_TOKEN:-}" || { echo "Set CLOUDFLARE_API_TOKEN first (see the DNS section of the Makefile)."; exit 1; }
endef

dns-env: $(DNSCONTROL) ## Install DNSControl (bin/dnscontrol) and print its version
	$(DNSCONTROL) version
.PHONY: dns-env

# Offline and deterministic, so it fails the build like `make check`.
dns-check: $(DNSCONTROL) ## Validate deps/dnsconfig.js and its policy rules (offline; fails on problems)
	$(DNSCONTROL) check $(DNSCONTROL_ARGS)
	$(DNSCONTROL) print-ir $(DNSCONTROL_ARGS) --out bin/dns-ir.json
	bash deps/check-dns-policy.sh bin/dns-ir.json
.PHONY: dns-check

dns-preview: dns-check ## Compare deps/dnsconfig.js with the live Cloudflare zones (token; fails on drift)
	$(require-cloudflare-token)
	$(DNSCONTROL) preview $(DNSCONTROL_ARGS) $(DNSCONTROL_CREDS) --expect-no-changes
.PHONY: dns-preview

dns-probe: ## Check registry, DNSSEC, mail records, HTTPS, and redirects from outside (network; fails on problems)
	bash deps/probe-dns.sh
.PHONY: dns-probe

# What the daily workflow runs. -k (or the workflow's separate steps) runs
# the probe even when preview finds drift.
dns-drift: dns-preview dns-probe ## Run dns-preview and dns-probe
.PHONY: dns-drift

dns-import: $(DNSCONTROL) ## Export the live zones to bin/live-zones.js to compare with deps/dnsconfig.js (token)
	$(require-cloudflare-token)
	$(DNSCONTROL) get-zones $(DNSCONTROL_CREDS) --format=js --out=bin/live-zones.js cloudflare $(DNS_ZONES)
	@echo "Wrote bin/live-zones.js. Compare it with deps/dnsconfig.js; don't commit it."
.PHONY: dns-import

# Local only. Shows the planned changes and asks before applying them.
dns-push: dns-check ## Apply deps/dnsconfig.js to Cloudflare after confirming (edit token; never in CI)
	@test -z "$${CI:-}" || { echo "dns-push doesn't run in CI."; exit 1; }
	$(require-cloudflare-token)
	$(DNSCONTROL) preview $(DNSCONTROL_ARGS) $(DNSCONTROL_CREDS)
	@read -r -p "Apply these changes to Cloudflare? [y/N] " answer && [ "$$answer" = y ]
	$(DNSCONTROL) push $(DNSCONTROL_ARGS) $(DNSCONTROL_CREDS)
.PHONY: dns-push

clean: ## Remove public/, the downloaded tool binaries, and the theme's node_modules/
	$(RM) -r public bin/htmltest-cache bin/htmltest-dependencies-cache $(THEME_DIR)/node_modules
	$(RM) ${HUGO} bin/LICENSE bin/README.md bin/hugo_*.tar.gz bin/hugo_*_checksums.txt
	$(RM) ${HTMLTEST} bin/htmltest_*.tar.gz bin/htmltest_*_checksums.txt
	$(RM) ${DNSCONTROL} bin/dnscontrol_*.tar.gz bin/dnscontrol_*_checksums.txt bin/dns-ir.json bin/live-zones.js
.PHONY: clean

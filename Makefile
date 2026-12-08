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

.PHONY: hugo-env
hugo-env: $(HUGO)
	$(HUGO) --help
	$(HUGO) version
	$(HUGO) env

### CV/Resume
# The resume linked from the site is static/res.pdf, updated by hand; there is
# no automated download (the old Bintray source shut down in 2021).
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

# Sizes for icon file. Browsers use 16-48px from favicon.ico; larger icons
# come from apple-touch-icon.png, so omitting them keeps the .ico small.
icoSizes:=16 32 48
static/img/favicon.ico: static/img/favicon-master.svg
	$(foreach _icoSize,$(icoSizes),inkscape -w $(_icoSize) -h $(_icoSize) -o static/img/favicon-$(_icoSize).png $<;)
	convert $(addsuffix .png,$(addprefix static/img/favicon-,$(icoSizes))) $@
	identify $@ || echo 'Failed to identify.'
	$(RM) $(addsuffix .png,$(addprefix static/img/favicon-,$(icoSizes)))
.SECONDARY: static/img/favicon.ico

static/img/apple-touch-icon.png: static/img/favicon-master.svg
	inkscape -w 180 -h 180 -o $@ $<
.SECONDARY: static/img/apple-touch-icon.png

static/img/sharing-default.png: static/img/linkedin-featured.svg
	inkscape -w 1200 -h 630 -o $@ $<

static/img/logo-small.png: static/img/logo-pacifico.svg
	inkscape -w 241 -h 42 -o $@ $<

static/img/logo.png: static/img/logo-pacifico.svg
	inkscape -w 321 -h 56 -o $@ $<

# List of images to create under static/img
IMG_CONVERT:=									\
logo-small.png									\
logo.png										\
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
# Actions' generate-min) does not need Inkscape; Bitbucket's generate-debug
# runs this to check the sources still rasterize.
img-deps: $(addprefix static/img/,${IMG_CONVERT}) $(addprefix static/img/clients/,${IMG_CLIENTS}) ## Regenerate rasterized images from SVG sources (needs inkscape, imagemagick)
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
clean: ## Remove public/ and the downloaded Hugo binary
	$(RM) -r public
	$(RM) ${HUGO} bin/LICENSE bin/README.md bin/hugo_*.tar.gz bin/hugo_*_checksums.txt
.PHONY: clean

.PHONY: help install check check-fast check-unwrapped light build release release-dry deploy verify version
.DEFAULT_GOAL := help

help: ## Show targets
	@awk 'BEGIN{FS=":.*##"; printf "Targets:\n"} /^[a-zA-Z_-]+:.*##/ {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## Install from the lockfile
	bun install --frozen-lockfile

# The test step holds a host test slot when `factory` is installed (CI has none and runs the bare command). Lint and
# typecheck run bare before it: queued behind the slot, their wait cost more than their run. Run these targets bare: a slot
# run around them would swallow their step names.
slot = $(if $(shell command -v factory 2>/dev/null),factory slot run --name "basalt-ui-mail $(1)" --,)

build: ## Build the package's dist and .d.ts. Needs make install first
	$(call slot,build) bun run build

check: check-fast build ## Run all local validation: check-fast, then the package build. Non-zero on failure

check-fast: check-unwrapped install ## Fmt, lint, typecheck and tests, without the build
	bun run fmt:check
	bun run lint:basalt
	bun run typecheck
	$(call slot,light) make --no-print-directory light

check-unwrapped:
	@if [ "$$FACTORY_SLOT_ACTIVE" = 1 ] && [ "$$FACTORY_ROLE" = lead ]; then \
		echo "make check and check-fast take their own test slots: run them bare, not under \`factory slot run\`" >&2; exit 2; fi

light: ## Tests, in the test slot
	bun run test

# The demo: CI deploys it to a Cloudflare Worker on a push to master that touches it (.github/workflows/deploy-web.yml).
SITE := https://mail.basalt-ui.com

deploy: ## Nothing to run by hand: CI deploys the demo on a push to master
	@echo 'deployed by CI on push'

version: ## Print the commit the live demo was built from
	@curl -fsS --max-time 20 $(SITE)/commit.txt

verify: ## Check the live demo: / and a deep link serve the app, and its commit is current
	@bash scripts/verify-web.sh "$(SITE)"

# PKG has no default: a release names its package (AGENTS.md).
# The tool is basalt-release of basalt-config; it installs nothing itself and runs the changie in node_modules.
release-dry: install ## Preview the next release of PKG=<package> from origin/master; changes nothing
	@bun run basalt-release dry "$(PKG)"

release: install ## Release PKG=<package>: preview, confirm the version, publish from CI, wait for npm
	@bun run basalt-release release "$(PKG)"

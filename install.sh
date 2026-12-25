#!/bin/sh
# Installs CrewDraft on macOS and Linux, and what it needs: Git and Node.js.
# Anything you already have is left alone.
#
#   curl -fsSL https://raw.githubusercontent.com/Arnab-apk/crewdraft/main/install.sh | sh
#
# CREWDRAFT_DRY_RUN=1 only shows what it would do.
set -eu

FROM=${CREWDRAFT_FROM:-github:Arnab-apk/crewdraft}
NVM=v0.42.0

say() { printf '%s\n' "$*"; }
fail() { say "" "$*" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }
run() {
  say "  > $*"
  [ -n "${CREWDRAFT_DRY_RUN:-}" ] || "$@"
}
# As administrator, but only when that is needed.
admin() {
  if [ "$(id -u)" = 0 ]; then run "$@"
  elif has sudo; then run sudo "$@"
  else fail "Please ask your administrator to run: $*"
  fi
}

install_git() {
  if has brew; then run brew install git
  elif [ "$(uname)" = Darwin ]; then
    run xcode-select --install || true
    fail "Finish the window that opened, then run this again."
  elif has apt-get; then admin apt-get update -q && admin apt-get install -y -q git
  elif has dnf; then admin dnf install -y git
  elif has pacman; then admin pacman -S --noconfirm git
  elif has zypper; then admin zypper install -y git
  elif has apk; then admin apk add git
  else fail "Please install Git first: https://git-scm.com"
  fi
}

node_ok() {
  has node && node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)'
}

install_node() {
  if has brew; then
    run brew install node
    return
  fi
  # For you only, so it needs no administrator and changes nothing else.
  has bash && has curl || fail "Please install Node.js 22.13 or newer first: https://nodejs.org"
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  if [ ! -s "$NVM_DIR/nvm.sh" ]; then
    say "  > nvm $NVM, a tool that keeps Node.js in your home folder"
    if [ -z "${CREWDRAFT_DRY_RUN:-}" ]; then
      mkdir -p "$NVM_DIR"
      curl -fsSL --retry 5 --retry-delay 2 "https://raw.githubusercontent.com/nvm-sh/nvm/$NVM/install.sh" | bash >/dev/null 2>&1 || true
      [ -s "$NVM_DIR/nvm.sh" ] || fail "nvm could not be installed. Get Node.js at https://nodejs.org and run this again."
    fi
  fi
  say "  > nvm install --lts"
  if [ -z "${CREWDRAFT_DRY_RUN:-}" ]; then
    set +eu
    . "$NVM_DIR/nvm.sh"
    nvm install --lts || fail "Node.js could not be installed. Get it at https://nodejs.org and run this again."
    set -eu
    # Very small systems lack a library that Node.js needs.
    if node --version 2>&1 | grep -q libatomic; then
      if has apt-get; then admin apt-get install -y -q libatomic1
      elif has dnf; then admin dnf install -y libatomic
      elif has zypper; then admin zypper install -y libatomic1
      fi
    fi
    node_ok || fail "Node.js was installed but does not start: $(node --version 2>&1)"
  fi
}

main() {
  say "CrewDraft needs Git and Node.js 22.13 or newer."
  say ""
  if has git; then say "Git      here"; else
    say "Git      missing, installing it"
    install_git
  fi
  NEW_NODE=
  if node_ok; then say "Node.js  here"; else
    say "Node.js  missing or too old, installing it"
    install_node
    NEW_NODE=1
  fi
  say "CrewDraft"
  PREFIX=
  if has npm; then
    GLOBAL=$(npm prefix -g)
    # A Node.js from the system often keeps its programs where only root may write.
    if [ ! -w "$GLOBAL/lib" ] && [ ! -w "$GLOBAL" ]; then PREFIX=$HOME/.local; fi
  fi
  if [ -n "$PREFIX" ]; then run npm install -g --no-fund --no-audit --prefix "$PREFIX" "$FROM"
  else run npm install -g --no-fund --no-audit "$FROM"
  fi
  [ -z "${CREWDRAFT_DRY_RUN:-}" ] || return 0

  BIN=${PREFIX:-$(npm prefix -g)}/bin
  VERSION=$("$BIN/crewdraft" --version) || fail "CrewDraft was installed but does not start. Please report it: https://github.com/Arnab-apk/crewdraft/issues"
  say ""
  say "CrewDraft $VERSION is ready."
  if [ -n "$NEW_NODE" ]; then say "Open a new terminal, then type: crewdraft"
  elif has crewdraft; then say "Type: crewdraft"
  else
    say "Add this line to your shell's start file, such as ~/.bashrc or ~/.zshrc:"
    say "  export PATH=\"$BIN:\$PATH\""
    say "Then open a new terminal and type: crewdraft"
  fi
  say "It helps you install and connect Claude Code or Codex the first time."
}

# At the end, so a download that was cut off does nothing.
main

#!/bin/zsh -f
set -eu
cd -- "${0:A:h}"
exec ./restore.command --previous "$@"

#!/bin/zsh
set -eu
HERE=${0:A:h}
cd "$HERE/.."
./node_modules/.bin/tsx ./src/scripts/play-release.ts "$@"

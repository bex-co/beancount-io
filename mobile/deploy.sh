#! /usr/bin/env bash

# https://docs.expo.dev/build/introduction/
# Local convenience for a manual release. CI (.github/workflows/deploy.yml)
# runs the same eas-cli commands directly, then tags `mobile-v<version>`.
# Usage: yarn deploy [ios|android|all]   (default: all)

set -e # exit on error

PLATFORM="${1:-all}"

case "$PLATFORM" in
  ios | android | all) ;;
  *)
    echo "Usage: yarn deploy [ios|android|all]" >&2
    exit 1
    ;;
esac

# Install exactly what yarn.lock records, including eas-cli.
yarn install --frozen-lockfile

# No need for login; EXPO_TOKEN (or a prior `eas login`) authenticates the CLI.
# eas-cli is an exact devDependency, so releases run the version in yarn.lock.
# Keep it within eas.json's `cli.version` range when upgrading.

# This never publishes an over-the-air update: that would reach installed store
# builds at once. Use .github/workflows/mobile-hotfix.yml, which has a reviewer.

deploy_ios() {
  # --auto-submit submits this exact build to the App Store once it finishes
  # (server-side), avoiding the `submit --latest` race with --no-wait.
  echo "Building and submitting iOS app..."
  ./node_modules/.bin/eas build --platform ios --profile production --auto-submit --non-interactive --no-wait
}

deploy_android() {
  echo "Building and submitting Android app..."
  ./node_modules/.bin/eas build --platform android --profile production --auto-submit --non-interactive --no-wait
}

if [[ "$PLATFORM" == "ios" || "$PLATFORM" == "all" ]]; then
  deploy_ios
fi

if [[ "$PLATFORM" == "android" || "$PLATFORM" == "all" ]]; then
  deploy_android
fi

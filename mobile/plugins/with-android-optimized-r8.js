const { withAppBuildGradle } = require("expo/config-plugins");

// Google Play requires apps with over 10 MB of DEX to reach 25% obfuscation,
// optimization and shrinking (enforced from 2027-02-15). Expo's template
// passes proguard-android.txt, whose -dontoptimize turns R8 optimization off,
// so the optimization metric fails even with minify on. The optimizing
// defaults keep every metric above 80% and the DEX near 13 MB, down from 59.
const DEFAULT_RULES = 'getDefaultProguardFile("proguard-android.txt")';
const OPTIMIZING_RULES =
  'getDefaultProguardFile("proguard-android-optimize.txt")';

function useOptimizingRules(buildGradle) {
  if (buildGradle.includes(OPTIMIZING_RULES)) return buildGradle;
  if (!buildGradle.includes(DEFAULT_RULES)) {
    throw new Error(
      `with-android-optimized-r8: android/app/build.gradle no longer contains ${DEFAULT_RULES}; ` +
        "update this plugin so release builds keep R8 optimization on.",
    );
  }
  return buildGradle.replace(DEFAULT_RULES, OPTIMIZING_RULES);
}

module.exports = function withAndroidOptimizedR8(config) {
  return withAppBuildGradle(config, (config) => {
    config.modResults.contents = useOptimizingRules(config.modResults.contents);
    return config;
  });
};
module.exports.DEFAULT_RULES = DEFAULT_RULES;
module.exports.OPTIMIZING_RULES = OPTIMIZING_RULES;
module.exports.useOptimizingRules = useOptimizingRules;

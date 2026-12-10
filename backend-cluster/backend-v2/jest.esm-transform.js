// Turns the ESM-only packages jest.config.js names into CommonJS for Jest,
// converting module syntax only: at target ES2022 class fields stay native.
//
// Not ts-jest: ts-jest keeps one config per Jest project, so the first ts-jest
// transform to run (the one for src/**/*.ts) decides the options of every other
// and these files were compiled at tsconfig.json's es2018. That target moves
// class field initializers above a `super(...)` written inside a comma
// expression, as jose >= 6.3's bundled errors.js does, so constructing any
// JOSEError threw a ReferenceError under Jest (never in Node).
const { createHash } = require("crypto");
const { readFileSync } = require("fs");
const ts = require("typescript");

const compilerOptions = {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2022,
  allowJs: true,
  esModuleInterop: true,
  sourceMap: true,
};

const transformerKey = createHash("sha1")
  .update(readFileSync(__filename))
  .update(ts.version)
  .digest("hex");

module.exports = {
  getCacheKey(sourceText, sourcePath) {
    return createHash("sha1")
      .update(transformerKey)
      .update(sourcePath)
      .update(sourceText)
      .digest("hex");
  },
  process(sourceText, sourcePath) {
    const { outputText, sourceMapText } = ts.transpileModule(sourceText, {
      fileName: sourcePath,
      compilerOptions,
    });
    return { code: outputText, map: sourceMapText };
  },
};

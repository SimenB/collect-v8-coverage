'use strict';

const assert = require('node:assert');
const { test } = require('node:test');
const vm = require('node:vm');
const { CoverageInstrumenter } = require('./');

const source = `exports.pick = function pick(value) {
  if (value === 1) {
    return 'one';
  } else if (value === 2) {
    return 'two';
  }
  return 'many';
};`;

// Kept alive, like a test environment that a timer or socket still holds.
const loadedModules = [];

// Compiles the same source again in a new context, as Jest does per test file.
function load(filename) {
  const module = { exports: {} };
  vm.compileFunction(source, ['exports'], {
    filename,
    parsingContext: vm.createContext({}),
  })(module.exports);
  loadedModules.push(module);
  return module.exports;
}

async function collect(filename, run) {
  const instrumenter = new CoverageInstrumenter();
  await instrumenter.startInstrumenting();
  run();
  const result = await instrumenter.stopInstrumenting();
  const { functions } = result
    .filter(({ url }) => url.endsWith(filename))
    .sort((a, b) => b.scriptId - a.scriptId)[0];
  const { isBlockCoverage, ranges } = functions.find(
    ({ functionName }) => functionName === 'pick',
  );
  return {
    isBlockCoverage,
    unusedCode: ranges
      .filter(({ count }) => count === 0)
      .map(({ startOffset, endOffset }) => source.slice(startOffset, endOffset))
      .join('\n'),
  };
}

test('reports the branches each run used', async () => {
  const first = await collect('/first.js', () => load('/first.js').pick(1));
  assert.strictEqual(first.isBlockCoverage, true);
  assert.doesNotMatch(first.unusedCode, /'one'/);
  assert.match(first.unusedCode, /'two'/);

  const second = await collect('/first.js', () => load('/first.js').pick(2));
  assert.strictEqual(second.isBlockCoverage, true);
  assert.match(second.unusedCode, /'one'/);
  assert.doesNotMatch(second.unusedCode, /'two'/);
});

test('reports the branches of code loaded between two runs', async () => {
  await collect('/between.js', () => load('/between.js').pick(1));

  const { pick } = load('/between.js');
  const second = await collect('/between.js', () => pick(2));

  assert.strictEqual(second.isBlockCoverage, true);
  assert.match(second.unusedCode, /'one'/);
  assert.doesNotMatch(second.unusedCode, /'two'/);
});

test('compiles from the cache again after collecting', async () => {
  const largeSource = Array.from(
    { length: 20_000 },
    (_, i) => `function f${i}(a) { return a + ${i}; }`,
  ).join('\n');
  const compileTime = () => {
    const start = process.hrtime.bigint();
    new vm.Script(largeSource, { filename: '/large.js' });
    return Number(process.hrtime.bigint() - start);
  };
  await collect('/last.js', () => load('/last.js').pick(1));

  const first = compileTime();
  const again = Math.min(...Array.from({ length: 5 }, compileTime));

  assert.ok(again < first / 2, `first: ${first} ns, again: ${again} ns`);
});

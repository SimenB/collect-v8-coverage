'use strict';

const { Session } = require('inspector');
const { promisify } = require('util');
const { setFlagsFromString } = require('v8');
const { isMainThread } = require('worker_threads');

class CoverageInstrumenter {
  constructor() {
    this.session = new Session();

    this.postSession = promisify(this.session.post.bind(this.session));
  }

  async startInstrumenting() {
    // V8 reuses the compiled code of a source it has already seen, but stopping
    // precise coverage removes that code's block counters. Without this, a file
    // that is compiled again after the first run can lose its branch coverage.
    setFlagsFromString('--no-compilation-cache');

    this.session.connect();

    // Collect the previous test file's garbage first, or starting precise
    // coverage holds it forever: https://github.com/nodejs/node/issues/44364
    await this.postSession('HeapProfiler.collectGarbage');

    await this.postSession('Profiler.enable');

    await this.postSession('Profiler.startPreciseCoverage', {
      callCount: true,
      detailed: true,
    });
  }

  async stopInstrumenting() {
    const {result} = await this.postSession(
      'Profiler.takePreciseCoverage',
    );

    await this.postSession('Profiler.stopPreciseCoverage');

    await this.postSession('Profiler.disable');

    // The flag applies to every thread, so a worker thread leaves the cache off:
    // turning it on could affect others that are still collecting coverage.
    if (isMainThread) {
      setFlagsFromString('--compilation-cache');
    }

    // When using networked filesystems on Windows, v8 sometimes returns URLs
    // of the form file:////<host>/path. These URLs are not well understood
    // by NodeJS (see https://github.com/nodejs/node/issues/48530).
    // We circumvent this issue here by fixing these URLs.
    // FWIW, Python has special code to deal with URLs like this
    // https://github.com/python/cpython/blob/bef1c8761e3b0dfc5708747bb646ad8b669cbd67/Lib/nturl2path.py#L22C1-L22C1
    if (process.platform === 'win32') {
      const prefix = 'file:////';
      result.forEach(res => {
        if (res.url.startsWith(prefix)) {
          res.url = 'file://' + res.url.slice(prefix.length);
        }
      })
    }

    return result;
  }
}

module.exports.CoverageInstrumenter = CoverageInstrumenter;

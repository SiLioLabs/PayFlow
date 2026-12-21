#!/usr/bin/env node
/**
 * check-node-version.cjs
 *
 * Runs as an `engines` preinstall check. Exits 1 with a clear message when
 * the running Node version is below the project minimum (22.13.0), where
 * `node:sqlite` no longer requires the experimental flag.
 */

"use strict";

const MIN_MAJOR = 22;
const MIN_MINOR = 13;
const MIN_VERSION = `${MIN_MAJOR}.${MIN_MINOR}.0`;

const [major, minor] = process.version
  .replace("v", "")
  .split(".")
  .map(Number);

if (major < MIN_MAJOR || (major === MIN_MAJOR && minor < MIN_MINOR)) {
  process.stderr.write(
    `\nERROR: PayFlow requires Node.js >= ${MIN_VERSION}.\n` +
      `       You are running ${process.version}.\n\n` +
      `       The indexer uses node:sqlite without a flag, supported from\n` +
      `       Node 22.13.0. Please upgrade:\n\n` +
      `         nvm install 22.13 && nvm use 22.13\n` +
      `         # or: https://nodejs.org/en/download\n\n`,
  );
  process.exit(1);
}

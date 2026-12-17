#!/usr/bin/env node
import { runCli } from '../dist/cli/index.js';

runCli(process.argv.slice(2))
  .then((exitCode) => {
    if (exitCode !== 0) {
      process.exit(exitCode);
    }
  })
  .catch((err) => {
    console.error('Fatal SlottD CLI error:', err);
    process.exit(1);
  });

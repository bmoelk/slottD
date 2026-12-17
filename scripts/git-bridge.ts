import { runBridgeCommand } from '../src/cli/commands/bridge.js';

runBridgeCommand(process.argv.slice(2)).then((code) => {
  if (code !== 0) process.exit(code);
});

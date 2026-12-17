import { SLOTTD_VERSION } from '../version.js';
import { runInitCommand } from './commands/init.js';
import { runDevCommand } from './commands/dev.js';
import { runBridgeCommand } from './commands/bridge.js';
import { runMigrateCommand } from './commands/migrate.js';
import { runSyncCommand } from './commands/sync.js';
import { runMediaCommand } from './commands/media.js';
import { runDoctorCommand } from './commands/doctor.js';

function printHelp() {
  console.log(`@brainendeavor/slottd CLI v${SLOTTD_VERSION}

Usage: slottd <command> [options]

Commands:
  init [dir]          Scaffold a new Tier 2 SlottD instance (zero-secrets config)
  dev                 Launch Git Bridge (or detect Briefcase) + wrangler dev
  bridge              Run the standalone Universal Node Git Bridge (:8788)
  migrate [status]    Sync bundled D1 SQL migrations and apply via Wrangler
  sync <action>       Trigger hydrate | export | release against SlottD (/ext/*)
  media sync          Upload local media assets to R2 + D1 with descriptive keys
  doctor              Verify wrangler.toml hygiene, migrations, bridge, and version

Global Options:
  -v, --version       Print CLI version
  -h, --help          Show help (pass --help to any subcommand for details)`);
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<number> {
  const command = argv[0];

  if (!command || command === '--help' || command === '-h' || command === 'help') {
    printHelp();
    return 0;
  }

  if (command === '--version' || command === '-v') {
    console.log(`@brainendeavor/slottd v${SLOTTD_VERSION}`);
    return 0;
  }

  const rest = argv.slice(1);
  try {
    switch (command) {
      case 'init':
        return await runInitCommand(rest);
      case 'dev':
        return await runDevCommand(rest);
      case 'bridge':
        return await runBridgeCommand(rest);
      case 'migrate':
        return await runMigrateCommand(rest);
      case 'sync':
        return await runSyncCommand(rest);
      case 'media':
        return await runMediaCommand(rest);
      case 'doctor':
        return await runDoctorCommand(rest);
      default:
        console.error(`❌ Unknown command: "${command}". Run "slottd --help" for usage.`);
        return 1;
    }
  } catch (err: any) {
    console.error(`❌ [slottd ${command}] ${err.message}`);
    return 1;
  }
}

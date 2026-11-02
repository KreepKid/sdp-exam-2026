import { loadConfig } from './config.js';
import { CoreShell } from './core/CoreShell.js';

let shell;
let shuttingDown = false;

async function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  const deadline = setTimeout(() => {
    console.error('Shutdown deadline exceeded; buffered telemetry may not be persisted.');
    process.exit(1);
  }, 30000);
  deadline.unref();
  try { await shell?.stop(); }
  catch { console.error('Shutdown could not persist all buffered records.'); exitCode = 1; }
  clearTimeout(deadline);
  process.exitCode = exitCode;
}

process.once('SIGINT', () => { void shutdown(); });
process.once('SIGTERM', () => { void shutdown(); });

try {
  shell = new CoreShell(loadConfig());
  await shell.start();
  console.info(`ARL core shell listening on port ${shell.config.PORT}`);
} catch {
  console.error('Startup failed. Check environment settings, database availability, and applied Prisma migrations.');
  await shutdown(1);
}

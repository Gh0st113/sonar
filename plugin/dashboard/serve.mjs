// Starts the local HTTP server for the dashboard on 127.0.0.1 (100% offline, built-in Refresh button).
// Usage: node serve.mjs [--port <n>] [--no-open] [--update-timeout <s>]
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { UPDATE_TIMEOUT_DEFAULT } from './lib/settings.mjs';
import { createServer, DEFAULT_PORT, LOCAL_HOST, parseServerOptions, runDefaultUpdate } from './lib/server.mjs';

const HELP = `Usage: conso-tokens serve [--port <n>] [--no-open] [--update-timeout <s>]

  --port <n>            TCP port on ${LOCAL_HOST} (default: ${DEFAULT_PORT}, 0 = OS-assigned free port)
  --no-open             do not open the browser automatically (legacy name: --sans-ouvrir)
  --update-timeout <s>  max time per Refresh step (5-3600 s; default: config or ${UPDATE_TIMEOUT_DEFAULT} s)
  --help, -h            show this help`;

function openBrowser(url) {
  let cmd;
  let args;
  if (process.platform === 'win32') { cmd = 'cmd.exe'; args = ['/c', 'start', '', url]; }
  else if (process.platform === 'darwin') { cmd = 'open'; args = [url]; }
  else { cmd = 'xdg-open'; args = [url]; }
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  } catch {
    // Non-blocking launch: the URL is still printed in the console
  }
}

async function main(argv) {
  let opts;
  try { opts = parseServerOptions(argv); }
  catch (e) {
    console.error(`conso-tokens serve: ${e.message}\n\n${HELP}`);
    process.exit(2);
  }
  if (opts.help) {
    console.log(HELP);
    return;
  }

  const cfg = await import('./lib/config.mjs');
  const { writePageSettings, capturePageSettings } = await import('./lib/page-settings.mjs');
  const here = cfg.HERE;
  const dataDir = cfg.DATA_DIR;
  const timeoutMs = (opts.updateTimeoutS ?? cfg.UPDATE_TIMEOUT_S) * 1000;
  const runUpdate = updateOpts => runDefaultUpdate(here, { ...updateOpts, timeoutMs });
  const settings = {
    read: cfg.reloadAntigravity,
    write: enabled => writePageSettings(cfg.DATA_DIR, enabled),
    capture: () => capturePageSettings(cfg.DATA_DIR),
  };

  const { start, stop } = createServer({
    pageDir: join(here, 'page'),
    dataDir,
    runUpdate,
    settings,
    port: opts.port,
  });

  let info;
  try { info = await start(); }
  catch (e) {
    if (e.code === 'EADDRINUSE') {
      console.error(`conso-tokens serve: port ${opts.port} is already in use (try --port <other>).`);
    } else {
      console.error(`conso-tokens serve: failed to start (${e.message})`);
    }
    process.exit(1);
  }

  console.log(`Dashboard:   ${info.url}`);
  console.log(`Data served: ${join(dataDir, 'export')}`);
  console.log('Stop:        Ctrl+C');
  if (!opts.noOpen) openBrowser(info.url);

  let stopping = false;
  const shutdown = async () => {
    if (stopping) process.exit(130);
    stopping = true;
    await stop();
    process.exit(0);
  };
  const signals = process.platform === 'win32' ? ['SIGINT', 'SIGTERM', 'SIGBREAK'] : ['SIGINT', 'SIGTERM'];
  for (const sig of signals) process.on(sig, shutdown);
}

await main(process.argv.slice(2));

/** 进程入口：读环境变量、监听端口、处理 SIGINT/SIGTERM 优雅关闭。 */

import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig();
const app = createApp({ config });
const storeKind = config.databaseUrl === undefined ? 'memory' : config.databaseUrl.startsWith('mysql://') ? 'mysql' : 'postgres';

app.server.listen(config.port, config.isProduction ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`[server] 监听 http://127.0.0.1:${config.port} (env=${config.nodeEnv}, store=${storeKind})`);
});

app.server.on('error', (error) => {
  console.error('[server] 监听失败', error);
  process.exitCode = 1;
});

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] 收到 ${signal}，开始优雅关闭`);
  try {
    await app.close();
    process.exit(0);
  } catch (error) {
    console.error('[server] 关闭时出错', error);
    process.exit(1);
  }
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

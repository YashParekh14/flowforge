import { migrate } from './db.ts';
import { startWorker } from './engine.ts';
import { buildServer } from './server.ts';
await migrate();
startWorker();
await buildServer().listen({ port: Number(process.env.PORT ?? 3000), host: process.env.HOST ?? '127.0.0.1' });
console.log(`FlowForge on http://localhost:${process.env.PORT ?? 3000}`);

import { criarApp, migrar } from './app.js';

const app = await criarApp({ logger: true });
await migrar();
const porta = Number(process.env.PORT || 3000);
await app.listen({ port: porta, host: '0.0.0.0' });

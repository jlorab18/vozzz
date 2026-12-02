import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { assistantOptionsFromEnv, createAssistantMiddleware } from './server/assistant.js';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const assistant = () => createAssistantMiddleware(assistantOptionsFromEnv(env));
  return {
    plugins: [react(), {
      name: 'vozzz-claude',
      configureServer(server) { server.middlewares.use(assistant()); },
      configurePreviewServer(server) { server.middlewares.use(assistant()); },
    }],
    server: { port: 5173, open: true },
  };
});

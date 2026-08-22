import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { dataServer } from './scripts/dataServer';

export default defineConfig({
  plugins: [react(), dataServer()],
  worker: { format: 'es' },
  build: { target: 'es2020' },
});

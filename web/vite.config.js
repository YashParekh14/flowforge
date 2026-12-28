import react from '@vitejs/plugin-react';
export default {
  plugins: [react()],
  build: { target: 'es2022' },
  server: { proxy: { '/api': 'http://localhost:3000', '/hooks': 'http://localhost:3000' } },
};

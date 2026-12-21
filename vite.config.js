import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        admin: resolve(__dirname, 'admin.html'),
        partners: resolve(__dirname, 'partners.html'),
        providers: resolve(__dirname, 'proveedores.html'),
        business: resolve(__dirname, 'business.html'),
        customer: resolve(__dirname, 'customer.html')
      }
    }
  }
});

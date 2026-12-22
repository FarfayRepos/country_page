import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  // En desarrollo (`npm run dev`) se leen las variables de Backend/.env, para
  // tener un solo archivo de configuración local (ej. VITE_API_BASE).
  // Vite solo expone al navegador las variables que empiezan con VITE_, así que
  // JWT_SECRET, RESEND_API_KEY, etc. nunca llegan al frontend.
  // En el build de producción se mantiene la carpeta del frontend.
  envDir: command === 'serve' ? '../Backend' : '.',
  plugins: [
    react({
      // Forzar a plugin-react a pasar por Babel para poder usar @babel/preset-flow
      babel: {
        presets: ['@babel/preset-flow'],
      },
    }),
  ],
  server: {
    host: true,
  },
}))

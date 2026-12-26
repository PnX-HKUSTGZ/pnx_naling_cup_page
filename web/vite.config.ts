import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
export default defineConfig({ plugins:[react()], css:{ postcss:{ plugins:[] } }, build:{ outDir:path.resolve(import.meta.dirname,'../public'), emptyOutDir:true }, server:{ port:5173 } })

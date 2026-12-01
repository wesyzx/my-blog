import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const output = process.env.BLOG_CREATE_BUILD_DIR
  ? path.resolve(process.env.BLOG_CREATE_BUILD_DIR)
  : path.resolve(root, '../../artifacts/blog-create')
const { build } = await import(process.env.ESBUILD_MODULE_PATH
  ? pathToFileURL(process.env.ESBUILD_MODULE_PATH).href : 'esbuild')
await fs.mkdir(output, { recursive: true })
await build({
  entryPoints: [path.join(root, 'main.js')],
  bundle: true,
  platform: 'browser',
  format: 'cjs',
  target: 'es2018',
  loader: { '.md': 'text' },
  external: ['obsidian'],
  outfile: path.join(output, 'main.js'),
})
for (const name of ['styles.css', 'manifest.json', 'README.md']) {
  await fs.copyFile(path.join(root, name), path.join(output, name))
}
await fs.mkdir(path.join(output, 'templates'), { recursive: true })
await fs.copyFile(path.join(root, 'templates/说说模板.md'), path.join(output, 'templates/说说模板.md'))
console.log(`Built single-file Obsidian plugin: ${output}`)

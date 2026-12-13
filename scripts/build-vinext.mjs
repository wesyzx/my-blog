import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const stage = join(root, '.tmp', 'vinext-build')
const deploy = process.argv.includes('--deploy')
const env = { ...process.env, BLOG_WORKERS_BUILD: '1', EDGEONE_INTERNATIONAL_HOME_CACHE: '1' }
const nextPackage = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const workerPackage = {
  ...nextPackage,
  type: 'module',
  engines: { node: '^22.12.0 || >=24.0.0' },
  allowScripts: [
    'esbuild',
    'unrs-resolver',
    'workerd',
    'rolldown',
    '@rolldown/binding-darwin-arm64',
    'lightningcss',
    'lightningcss-darwin-arm64',
  ],
  dependencies: {
    ...nextPackage.dependencies,
    '@cloudflare/vite-plugin': '2.0.0-rc.8',
    '@mdx-js/rollup': '3.1.1',
    '@vinext/cloudflare': '1.5.0',
    '@vitejs/plugin-react': '6.3.1',
    '@vitejs/plugin-rsc': '0.5.37',
    cf: '1.0.0-rc.7',
    react: '19.3.1',
    'react-dom': '19.3.1',
    'react-server-dom-webpack': '19.3.1',
    vinext: '1.4.7',
    vite: '8.3.0',
  },
}

mkdirSync(stage, { recursive: true })
// The production Worker owns the international host, so it must include the
// proxy and its isolated ISR destination. Food remains Node-only.
const excluded = new Set([join('app', 'food'), join('content', 'obsidian', 'food')])
for (const name of ['app', 'components', 'content', 'lib', 'public', 'scripts', 'proxy.ts', 'next.config.ts', 'postcss.config.mjs', 'tsconfig.json']) {
  const destination = join(stage, name)
  rmSync(destination, { recursive: true, force: true })
  cpSync(join(root, name), destination, {
    recursive: true,
    filter: (source) => !excluded.has(relative(root, source)),
  })
}
for (const name of ['cloudflare.config.ts', 'vinext-upstream.mjs', 'vite.config.mjs', 'worker.mjs']) {
  cpSync(join(root, 'cloudflare', 'vinext', name), join(stage, name))
}
writeFileSync(join(stage, 'package.json'), `${JSON.stringify(workerPackage, null, 2)}\n`)
const lockfile = join(stage, 'package-lock.json')
if (!existsSync(lockfile)) cpSync(join(root, 'package-lock.json'), lockfile)

function run(command, args) {
  const result = spawnSync(command, args, { cwd: stage, env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run('npm', [
  'install',
  '--include=optional',
  '--no-fund',
  '--no-audit',
])
run(process.execPath, ['scripts/bundle-data.mjs'])
run(process.execPath, ['node_modules/vinext/dist/cli.js', 'check'])
run(process.execPath, ['node_modules/vite/bin/vite.js', 'build'])
if (deploy) run(process.execPath, ['node_modules/@vinext/cloudflare/dist/cli.js', 'deploy', '--skip-build'])

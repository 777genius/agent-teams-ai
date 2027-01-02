import { mkdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { packageOpenCodeV2Delivery } from './delivery.js'
import { stageOpenCodeV2Graphs } from './stage.js'

const root = path.resolve(import.meta.dir, '..')
const platformKey = process.argv[2] ?? `${process.platform}-${process.arch}`
const [platform, arch] = platformKey.split('-')
if (!platform || !arch) throw new Error(`Unsupported OpenCode V2 engine platform: ${platformKey}`)
const metadata = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as { version: string }
const sourceCommit = process.env.ENGINE_SOURCE_COMMIT?.trim() || Bun.spawnSync(
  ['git', 'rev-parse', 'HEAD'], { cwd: root }).stdout.toString().trim()
if (!/^[a-f0-9]{40}$/.test(sourceCommit)) throw new Error('OpenCode V2 engine source commit is required')

const outputDirectory = path.join(root, 'dist')
const supportRoot = path.join(outputDirectory, 'opencode-v2-support')
const bundleDirectory = path.join(supportRoot, 'local-cli')
await rm(supportRoot, { recursive: true, force: true })
await mkdir(bundleDirectory, { recursive: true })
await stageOpenCodeV2Graphs(root, bundleDirectory, { portable: true, platform, arch, qualifiedPlatform: platformKey })
const descriptor = await packageOpenCodeV2Delivery({ root: supportRoot, outputDirectory,
  runtimeVersion: metadata.version, sourceCommit, platformKey })
console.log(JSON.stringify(descriptor, null, 2))

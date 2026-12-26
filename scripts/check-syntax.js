import {spawnSync} from 'node:child_process'
import {readdirSync} from 'node:fs'
import {join} from 'node:path'

let count = 0
function checkDirectory(dir) {
  for (const entry of readdirSync(dir, {withFileTypes:true})) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) checkDirectory(path)
    if (!entry.isFile() || !/\.[cm]?js$/.test(entry.name)) continue
    const result = spawnSync(process.execPath, ['--check', path], {stdio:'inherit'})
    if (result.error) throw result.error
    if (result.status !== 0) process.exitCode = 1
    count++
  }
}

for (const dir of ['src','public','scripts','tests']) checkDirectory(dir)
console.log(`Checked ${count} JavaScript files`)

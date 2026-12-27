import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'

const git = (...args) => execFileSync('git', args, {
  encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['pipe','pipe','pipe']
})
const envFile = /(^|\/)\.env(?:\.(?!example$)|$)/i
const patterns = [
  /\bsb_secret_[a-zA-Z0-9_-]{16,}/,
  /\bsk[-_][a-zA-Z0-9_-]{20,}/,
  /\b(?:MUNIM_ADMIN_PASSWORD|SARVAM_API_KEY|VOICE_KEY|VOICE_TOOL_SECRET|api-subscription-key|x-api-key)["']?\s*[:=]\s*["']?[\w./+~=-]{20,}/i,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/
]

function scan(objects) {
  const seen = new Set()
  for (const [id, path] of objects) {
    if (envFile.test(path)) throw Error('Environment files must stay outside Git: ' + path)
    if (seen.has(id)) continue
    seen.add(id)
    const kind = git('cat-file','-t',id).trim()
    if (!['blob','commit','tag'].includes(kind)) continue
    const content = git('cat-file','-p',id)
    if (patterns.some(re=>re.test(content))) throw Error('Possible credential in '+kind+' '+id.slice(0,10)+'. Review locally.')
  }
}

function staged() {
  const names = new Set(git('diff','--cached','--name-only','--diff-filter=ACMRT','-z').split('\0'))
  const files = []
  for (const line of git('ls-files','--stage','-z').split('\0')) {
    if (!line) continue
    const tab = line.indexOf('\t')
    const path = line.slice(tab+1)
    if (names.has(path)) files.push([line.slice(0,tab).split(' ')[1],path])
  }
  return files
}

function history(mode) {
  const refs = ['--all']
  if (mode==='--push') {
    const tips = readFileSync(0,'utf8').trim().split(/\r?\n/).filter(Boolean)
      .map(line=>line.split(' ')[1]).filter(id=>!/^0+$/.test(id))
    if (!tips.length) return []
    if (!tips.every(id=>/^[a-f0-9]{40,64}$/.test(id))) throw Error('Invalid Git push input.')
    refs.splice(0,1,...tips)
  } else if (mode!=='--all') throw Error('Use --all, --staged or --push.')
  return git('rev-list','--objects',...refs).split('\n').filter(Boolean).map(line=>{
    const [id,...name]=line.split(' ')
    return [id,name.join(' ')]
  })
}

try {
  const mode=process.argv[2] || '--all'
  scan(mode==='--staged' ? staged() : history(mode))
  console.log('Secret scan OK.')
} catch (err) {
  console.error('Munim secret check blocked this operation.',err.code || err.status ? 'Git scan failed.' : err.message)
  process.exitCode=1
}

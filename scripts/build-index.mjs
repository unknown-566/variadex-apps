// Builds index.json: every app in apps/<id>/ together with its releases from this repo.
// The Variadex launcher downloads only index.json, so it never calls the GitHub API itself.
//
//   node scripts/build-index.mjs           build index.json (the "Build index" workflow, after a merge or a release)
//   node scripts/build-index.mjs --check   only check the app folders (pull requests); exit code 1 on any problem
//
// Needs Node 20+ and, for the releases, GITHUB_TOKEN (set automatically inside GitHub Actions).

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const REPO = process.env.GITHUB_REPOSITORY ?? 'unknown-566/variadex-apps'
const BRANCH = process.env.INDEX_BRANCH ?? 'main'
const SHA = process.env.GITHUB_SHA ?? BRANCH
const CHECK = process.argv.includes('--check')
const API = process.env.GITHUB_API_URL ?? 'https://api.github.com'

const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/
const KEYS = new Set(['id', 'name', 'description', 'category', 'exe', 'args', 'asset', 'prerelease', 'author'])
const AUTHOR_KEYS = new Set(['name', 'github', 'links'])

const errors = []
const warnings = []
const fail = (where, msg) => errors.push(`${where}: ${msg}`)
const warn = (where, msg) => warnings.push(`${where}: ${msg}`)

// ---- app folders ------------------------------------------------------------------------

/** Width and height of a PNG, or null when the file is not a PNG. */
function pngSize(file) {
  const b = readFileSync(file)
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (b.length < 24 || sig.some((x, i) => b[i] !== x) || b.toString('ascii', 12, 16) !== 'IHDR') return null
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length }
}

/** A relative path inside the zip: no drive, no leading slash, no "." or ".." parts, no device names. */
function safeRelPath(p) {
  if (typeof p !== 'string' || !p || p.includes(':')) return false
  return p.split(/[\\/]/).every((s) => s && s !== '.' && s !== '..' && !/[. ]$/.test(s) && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s))
}

const https = (u) => typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/.test(u)

function readApp(id) {
  const dir = join('apps', id)
  const where = `apps/${id}`
  if (!ID.test(id)) fail(where, 'the folder name is the app id: lowercase letters, digits, "-" or "_", at most 40 characters')

  const jsonFile = join(dir, 'app.json')
  if (!existsSync(jsonFile)) return fail(where, 'app.json is missing')
  let app
  try { app = JSON.parse(readFileSync(jsonFile, 'utf8')) } catch (e) { return fail(`${where}/app.json`, `not valid JSON (${e.message})`) }
  if (typeof app !== 'object' || app === null || Array.isArray(app)) return fail(`${where}/app.json`, 'must be a JSON object')

  const at = `${where}/app.json`
  for (const k of Object.keys(app)) {
    if (k === 'version') fail(at, '"version" does not belong here: the version comes from the release tag (' + id + '-v1.2.3)')
    else if (!KEYS.has(k)) fail(at, `unknown field "${k}"`)
  }
  if (app.id !== id) fail(at, `"id" must be exactly the folder name "${id}"`)
  if (typeof app.name !== 'string' || !app.name.trim() || app.name.length > 60) fail(at, '"name" is required, at most 60 characters')
  if (app.description !== undefined && (typeof app.description !== 'string' || app.description.length > 300)) fail(at, '"description" must be text, at most 300 characters')
  if (app.category !== undefined && (typeof app.category !== 'string' || !app.category.trim() || app.category.length > 30)) fail(at, '"category" must be a short word like "Tools"')
  if (!safeRelPath(app.exe) || !/\.exe$/i.test(app.exe)) fail(at, '"exe" must be the .exe path inside the zip, e.g. "MyApp.exe" or "bin/MyApp.exe"')
  if (app.args !== undefined && (!Array.isArray(app.args) || app.args.some((a) => typeof a !== 'string'))) fail(at, '"args" must be a list of strings')
  if (app.asset !== undefined && (typeof app.asset !== 'string' || !app.asset)) fail(at, '"asset" must be a file name pattern like "*-win64.zip"')
  if (app.prerelease !== undefined && typeof app.prerelease !== 'boolean') fail(at, '"prerelease" must be true or false')

  const a = app.author
  if (typeof a !== 'object' || a === null || Array.isArray(a)) fail(at, '"author" is required: { "name": "...", "github": "https://github.com/...", "links": [...] }')
  else {
    for (const k of Object.keys(a)) if (!AUTHOR_KEYS.has(k)) fail(at, `unknown field "author.${k}"`)
    if (typeof a.name !== 'string' || !a.name.trim() || a.name.length > 60) fail(at, '"author.name" is required, at most 60 characters')
    if (a.github !== undefined && !(https(a.github) && /^https:\/\/github\.com\/[A-Za-z0-9-]+\/?$/.test(a.github))) fail(at, '"author.github" must look like https://github.com/username')
    if (a.links !== undefined) {
      if (!Array.isArray(a.links) || a.links.length > 6) fail(at, '"author.links" must be a list of at most 6 links')
      else a.links.forEach((l, i) => {
        if (typeof l?.label !== 'string' || !l.label.trim() || l.label.length > 30) fail(at, `"author.links[${i}].label" is required, at most 30 characters`)
        if (!https(l?.url)) fail(at, `"author.links[${i}].url" must start with https://`)
      })
    }
  }

  for (const [file, rule] of [['icon.png', 'icon'], ['banner.png', 'banner']]) {
    const f = join(dir, file)
    if (!existsSync(f)) { fail(where, `${file} is missing`); continue }
    const s = pngSize(f)
    if (!s) { fail(`${where}/${file}`, 'must be a PNG file'); continue }
    if (rule === 'icon' && (s.w !== s.h || s.w < 128 || s.w > 1024)) fail(`${where}/${file}`, `must be square, 128 to 1024 px (is ${s.w}x${s.h}); 256x256 is ideal`)
    if (rule === 'icon' && s.bytes > 512 * 1024) fail(`${where}/${file}`, 'must be at most 512 KB')
    if (rule === 'banner' && (s.w < 1000 || s.w / s.h < 3 || s.w / s.h > 5)) fail(`${where}/${file}`, `must be at least 1000 px wide and about 4:1 (is ${s.w}x${s.h}); 1600x400 is ideal`)
    if (rule === 'banner' && s.bytes > 2 * 1024 * 1024) fail(`${where}/${file}`, 'must be at most 2 MB')
  }
  return app
}

const appIds = existsSync('apps') ? readdirSync('apps').filter((d) => statSync(join('apps', d)).isDirectory()).sort() : []
const apps = appIds.map(readApp).filter(Boolean)

// ---- releases ---------------------------------------------------------------------------

async function allReleases() {
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'variadex-index' }
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  const out = []
  for (let page = 1; page <= 20; page++) {
    const r = await fetch(`${API}/repos/${REPO}/releases?per_page=100&page=${page}`, { headers })
    if (!r.ok) throw new Error(`GitHub answered ${r.status} for the release list`)
    const batch = await r.json()
    out.push(...batch)
    if (batch.length < 100) break
  }
  return out
}

/** Which app a tag belongs to: "<id>-v<semver>". The longest matching id wins, so "game" never takes "game-2" tags. */
function ownerOf(tag) {
  const ids = apps.map((a) => a.id).sort((x, y) => y.length - x.length)
  for (const id of ids) {
    if (tag.startsWith(id + '-v') && SEMVER.test(tag.slice(id.length + 2))) return id
  }
  return null
}

const byApp = new Map(apps.map((a) => [a.id, []]))
let releases = []
try {
  releases = await allReleases()
} catch (e) {
  if (CHECK) warn('releases', `${e.message}; release checks skipped`)
  else { console.error(e.message); process.exit(1) }
}
for (const r of releases) {
  if (r.draft) continue
  const id = ownerOf(r.tag_name)
  if (!id) { warn(`release ${r.tag_name}`, `the tag is not "<app id>-v<version>" for any folder in apps/, so no app shows it`); continue }
  const builds = r.assets.filter((x) => /\.zip(\.\d{3})?$/i.test(x.name) || x.name === 'variadex-manifest.json')
  if (!builds.length) { warn(`release ${r.tag_name}`, 'has no .zip asset, so it cannot be installed'); continue }
  byApp.get(id).push({
    tag_name: r.tag_name,
    name: r.name ?? null,
    body: r.body ?? '',
    draft: false,
    prerelease: r.prerelease,
    published_at: r.published_at,
    assets: r.assets.map((x) => ({ name: x.name, size: x.size, url: x.url, browser_download_url: x.browser_download_url, digest: x.digest ?? null })),
  })
}

// ---- report and write -------------------------------------------------------------------

for (const w of warnings) console.log(`::warning::${w}`)
for (const e of errors) console.log(`::error::${e}`)
if (errors.length) {
  console.error(`\n${errors.length} problem(s) found. Fix them before merging.`)
  process.exit(1)
}
if (CHECK) {
  console.log(`OK: ${apps.length} app folder(s) are valid.`)
  process.exit(0)
}

const raw = (id, file) => `https://raw.githubusercontent.com/${REPO}/${SHA}/apps/${id}/${file}`
const index = {
  format: 1,
  generated_from: SHA,
  apps: apps
    .filter((a) => {
      if (byApp.get(a.id).length) return true
      console.log(`::notice::${a.id} has no release yet, so it is left out of the index until the first "${a.id}-v1.0.0" release`)
      return false
    })
    .map((a) => ({
      id: a.id,
      name: a.name.trim(),
      description: a.description,
      category: a.category,
      repo: REPO,
      tag_prefix: `${a.id}-v`,
      exe: a.exe,
      args: a.args ?? [],
      asset: a.asset,
      prerelease: a.prerelease ?? false,
      author: { name: a.author.name.trim(), github: a.author.github, links: a.author.links ?? [] },
      icon: raw(a.id, 'icon.png'),
      banner: raw(a.id, 'banner.png'),
      releases: byApp.get(a.id),
    })),
}
writeFileSync('index.json', JSON.stringify(index, null, 1) + '\n')
console.log(`index.json: ${index.apps.length} app(s), ${index.apps.reduce((n, a) => n + a.releases.length, 0)} release(s)`)

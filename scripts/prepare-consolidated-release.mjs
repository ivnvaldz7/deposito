import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const output=path.resolve(process.argv[2]??path.join(root,'.tmp/consolidation-release/prepared'))
if(fs.existsSync(output))throw Error('Elegí una carpeta nueva para conservar la candidata congelada')
const live=path.join(root,'apps/platform/client/dist'),build=path.join(root,'.tmp/client-release-candidate')
const serverLive=path.join(root,'apps/platform/server/dist'),serverBuild=path.join(root,'.tmp/consolidation-release/server-build')
const read=f=>fs.readFileSync(f,'utf8'),json=f=>JSON.parse(read(f)),hash=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex')
function inventory(dir){return fs.readdirSync(dir,{recursive:true}).filter(f=>fs.statSync(path.join(dir,f)).isFile()).map(f=>({relative:f.replaceAll('\\','/'),hash:hash(path.join(dir,f))})).sort((a,b)=>a.relative.localeCompare(b.relative))}
const normalize=s=>s.replaceAll('OrdenesPage-partial-20261202.js','OrdenesPage-HASHHASH.js').replaceAll('use-ordenes-partial-20261202.js','use-ordenes-HASHHASH.js').replace(/([\w.-]+)-[A-Za-z0-9_-]{8}\.(js|css)/g,'$1-H.$2')
const lm=json(live+'/.vite/manifest.json'),bm=json(build+'/.vite/manifest.json')
const codes=Object.values(bm).map(v=>normalize(read(path.join(build,v.file))))
const changes=Object.entries(lm).filter(([k,v])=>!codes.includes(normalize(read(path.join(live,v.file))))).map(([k])=>k).sort()
assert.deepEqual(changes,['src/modules/deposito/App.tsx','src/modules/deposito/pages/ProduccionMultiPage.tsx'])
const js=inventory(serverBuild).filter(f=>f.relative.endsWith('.js'))
const serverChanges=js.filter(f=>!fs.existsSync(path.join(serverLive,f.relative))||read(path.join(serverLive,f.relative)).replaceAll('\r\n','\n')!==read(path.join(serverBuild,f.relative)).replaceAll('\r\n','\n')).map(f=>f.relative)
assert.deepEqual(serverChanges,['deposito/routes/index.js'])
fs.mkdirSync(output,{recursive:true})
fs.cpSync(build,path.join(output,'client'),{recursive:true})
// Preserve immutable assets for existing browser sessions and prior import maps.
for(const item of inventory(live)){if(!item.relative.startsWith('assets/'))continue;const dest=path.join(output,'client',item.relative);if(fs.existsSync(dest)){assert.equal(hash(dest),item.hash)}else{fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(live,item.relative),dest)}}
const oldHtml=read(live+'/index.html'),oldMap=oldHtml.match(/<script type="importmap">.*?<\/script>/)?.[0]
assert(oldMap,'Import map activo requerido')
let html=read(output+'/client/index.html').replace(/<script type="importmap">.*?<\/script>/,oldMap)
assert(html.includes(oldMap))
fs.writeFileSync(output+'/client/index.html',html)
fs.cpSync(serverBuild,output+'/server',{recursive:true})
// Snapshot only explicit source/config directories; never env files or secrets.
const folders=['apps/platform/client/src','apps/platform/client/public','apps/platform/server/src','packages/db/src','packages/db/prisma','packages/platform-core/src','scripts','docs','.agents']
const files=['package.json','package-lock.json','turbo.json','AGENTS.md','apps/platform/client/package.json','apps/platform/client/index.html','apps/platform/client/vite.config.ts','apps/platform/client/tsconfig.app.json','apps/platform/client/tsconfig.node.json','apps/platform/server/package.json','apps/platform/server/tsconfig.json','packages/db/package.json','packages/db/prisma.config.ts','packages/platform-core/package.json','packages/platform-core/tsconfig.json']
for(const folder of folders)fs.cpSync(path.join(root,folder),path.join(output,'source',folder),{recursive:true,filter:src=>!path.basename(src).startsWith('.env')})
files.push('apps/platform/client/tsconfig.json','apps/platform/client/vitest.config.ts','apps/platform/server/vitest.config.ts','packages/db/tsconfig.json','tsconfig.json','eslint.config.mjs')
for(const file of files){if(!fs.existsSync(path.join(root,file)))continue;const dest=path.join(output,'source',file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(root,file),dest)}
const record={createdAt:new Date().toISOString(),root,clientChanges:changes,serverChanges,clientLive:inventory(live),clientCandidate:inventory(output+'/client'),serverLive:inventory(serverLive),serverCandidate:inventory(output+'/server'),source:inventory(output+'/source'),serverFiles:['index.js','index.js.map','index.d.ts','index.d.ts.map'].map(file=>({file,liveHash:hash(path.join(serverLive,'deposito/routes',file)),candidateHash:hash(path.join(output,'server/deposito/routes',file))}))}
fs.writeFileSync(output+'/release.json',JSON.stringify(record,null,2))
console.log(JSON.stringify({prepared:output,clientChanges:changes,serverChanges,sourceFiles:record.source.length,clientFiles:record.clientCandidate.length},null,2))

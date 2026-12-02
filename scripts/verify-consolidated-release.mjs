import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const directory=path.resolve(process.argv[2]),record=JSON.parse(fs.readFileSync(directory+'/release.json','utf8'))
const client=directory+'/client',manifest=JSON.parse(fs.readFileSync(client+'/.vite/manifest.json','utf8'))
assert(!manifest['src/modules/deposito/pages/ProduccionMultiPage.tsx'],'La pantalla sigue incluida')
const html=fs.readFileSync(client+'/index.html','utf8')
const imports=JSON.parse(html.match(/<script type="importmap">(.*?)<\/script>/)[1]).imports
const cache=new Map()
function getModule(file){
 const absolute=path.resolve(file)
 assert(absolute.startsWith(path.resolve(client)+path.sep),'Dependencia fuera del paquete')
 if(!cache.has(absolute))cache.set(absolute,new vm.SourceTextModule(fs.readFileSync(absolute,'utf8'),{identifier:absolute}))
 return cache.get(absolute)
}
const js=Object.values(manifest).filter(v=>v.file.endsWith('.js')).map(v=>v.file)
const root=new vm.SourceTextModule(js.map(f=>'import '+JSON.stringify('/'+f)+';').join('\n'),{identifier:path.resolve(client,'verification.js')})
await root.link((specifier,parent)=>{
 let file=specifier.startsWith('/')?specifier:'/'+path.relative(client,path.resolve(path.dirname(parent.identifier),specifier)).replaceAll('\\','/')
 file=imports[file]??file
 return getModule(client+file)
})
function validate(dir,items){for(const item of items)assert.equal(createHash('sha256').update(fs.readFileSync(path.join(dir,item.relative))).digest('hex'),item.hash,item.relative)}
validate(client,record.clientCandidate);validate(directory+'/source',record.source);validate(directory+'/server',record.serverCandidate)
if(process.argv.includes('--live')){
 const live=path.join(record.root,'apps/platform/client/dist')
 validate(live,record.clientCandidate)
 for(const file of record.serverFiles)assert.equal(createHash('sha256').update(fs.readFileSync(path.join(record.root,'apps/platform/server/dist/deposito/routes',file.file))).digest('hex'),file.candidateHash)
 const health=await fetch('http://localhost:3000/api/health');assert.equal(health.status,200);assert.equal((await health.json()).db,'connected')
 const served=await fetch('http://localhost:3000/');assert.equal(await served.text(),fs.readFileSync(client+'/index.html','utf8'))
 for(const key of ['src/modules/deposito/App.tsx','src/modules/deposito/pages/OrdenesPage.tsx'])assert.equal((await fetch('http://localhost:3000/'+manifest[key].file)).status,200)
 console.log('Publicación en disco y HTTP verificada; DB conectada.')
}
console.log('PASS: '+cache.size+' módulos enlazados, multiinsumo fuera del manifiesto, fuentes y artefactos congelados íntegros. No se ejecutaron operaciones de stock.')

import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {publishClient} from './client-publish.mjs'
const directory=path.resolve(process.argv[2]),record=JSON.parse(fs.readFileSync(directory+'/release.json','utf8'))
function validate(dir,items){const base=path.resolve(dir);for(const item of items){const file=path.resolve(base,item.relative);assert(file.startsWith(base+path.sep));assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),item.hash,item.relative)}}
const live=path.join(record.root,'apps/platform/client/dist')
function check(){validate(live,record.clientLive);validate(directory+'/client',record.clientCandidate);validate(directory+'/source',record.source)}
check()
await publishClient(process.argv.includes('--apply')?['--all','--apply']:['--all'],{candidateDir:directory+'/client',liveDir:live,publicDir:path.join(record.root,'apps/platform/client/public'),beforeActivate(file){if(file==='index.html')check()}})

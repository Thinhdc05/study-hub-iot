import fs from 'node:fs'
import ts from 'typescript'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const read=p=>fs.readFileSync(p,'utf8')
const migrations='../../backend/src/main/resources/db/migration/'
const db={}, types={}, uses={}
for(const file of fs.readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort(new Intl.Collator('en',{numeric:true}).compare)){
 const sql=read(migrations+file).replace(/--.*/g,'').replace(/\/\*[\s\S]*?\*\//g,'')
 for(const [,op,t,body] of sql.matchAll(/\b(CREATE TABLE|ALTER TABLE)\s+(?:IF NOT EXISTS\s+)?(\w+)\s*([^;]*);/gi)){
  const fields=db[t]??={}
  const create=op.startsWith('CREATE')
  const input=create?body.trim().slice(1,-1):body
  for(let part of input.split(/,(?![^()]*\))/)){
   part=part.trim().replace(/\s+/g,' ')
   const fk=part.match(/FOREIGN KEY\s*\((\w+)\) REFERENCES (\w+)/i)
   if(fk && fields[fk[1]])fields[fk[1]].ref=fk[2]
   if(/^(CONSTRAINT|UNIQUE|CHECK|PRIMARY KEY|FOREIGN KEY)/i.test(part))continue
   if(!create){
    const drop=part.match(/^DROP COLUMN (?:IF EXISTS )?(\w+)/i)
    if(drop)delete fields[drop[1]]
    const alter=part.match(/^ALTER COLUMN (\w+) (.+)/)
    if(alter && fields[alter[1]]){
     const col=fields[alter[1]]
     if(alter[2].startsWith('TYPE '))col.type=alter[2].slice(5)
     if(alter[2].includes('NOT NULL'))col.required=alter[2].startsWith('SET')
    }
    if(!/^ADD COLUMN/i.test(part))continue
    part=part.replace(/^ADD COLUMN (?:IF NOT EXISTS )?/i,'')
   }
   const m=part.match(/^(\w+) ([\w]+(?:\([^)]*\))?(?:\[\])?)/)
   if(m)fields[m[1]]={type:m[2],required:/PRIMARY KEY|NOT NULL/.test(part),pk:/PRIMARY KEY/.test(part),ref:part.match(/REFERENCES (\w+)/)?.[1],file}
  }
 }
}
for(const feature of ['energy','systems','auth','notifications','dashboard','common']){
 const dir='../../frontend/src/'+(feature==='common'?'types':'features/'+feature)
 const source=ts.createSourceFile('types.ts',read(dir+(feature==='common'?'/api.ts':'/types.ts')),ts.ScriptTarget.Latest,true)
 for(const node of source.statements.filter(ts.isInterfaceDeclaration)){
  types[node.name.text]=Object.fromEntries(node.members.map(m=>[m.name.getText(),(m.questionToken?'? ':'')+m.type.getText().replace(/\s+/g,' ')]))
 }
 const refs=uses[feature]=Object.create(null)
 for(const path of fs.readdirSync(dir,{recursive:true}).filter(p=>/\.tsx?$/.test(p)&&!/(test|spec|types\.ts|api\.ts)/.test(p))){
  read(dir+'/'+path).split('\n').forEach((line,i)=>{
   for(const [,key] of line.matchAll(/\.(\w+)/g)){
    const list=refs[key]??=[]
    if(list.length<6)list.push(path.replaceAll('\\','/')+':'+(i+1))
   }
  })
 }
}
const keys=new Set(Object.values(types).flatMap(t=>Object.keys(t)))
for(const refs of Object.values(uses))for(const key in refs)if(!keys.has(key))delete refs[key]
const traces={}
const java='../../backend/src/main/java/'
for(const path of fs.readdirSync(java,{recursive:true}).filter(p=>/(Auth|User|System|Space|Energy|DailyEnergyUsage|DeviceLog|Notification|Telegram|DashboardConfig|Controller|EdgeSync)ServiceImpl.java$/.test(p))){
 const source=read(java+path)
 const name=path.split(/[\\/]/).pop().split('ServiceImpl')[0]
 for(const m of source.matchAll(/^    public [^(\n]+ (\w+)\([^{};]*\)\s*\{([\s\S]*?)^    \}/gm)){
  const calls=[...m[2].matchAll(/\b(\w+)\s*\.\s*(\w+)\s*\(/g)].filter(a=>/Repository$|Service$|Mapper$|Calculator$|^(repository|notifications|mapper|jwtProvider|passwordEncoder|securityService|currentUserProvider)$/.test(a[1])).map(a=>a[1]+'.'+a[2])
  traces[name+'.'+m[1]]={file:path.replaceAll('\\','/')+':'+source.slice(0,m.index).split('\n').length,calls:[...new Set(calls)],errors:[...new Set([...m[2].matchAll(/ErrorCode\.(\w+)/g)].map(a=>a[1]))]}
 }
}
fs.writeFileSync('src/study/catalog.json',JSON.stringify({db,types,uses,traces},null,2)+'\n')
for(const [t,cols] of Object.entries(db))console.log(t,Object.keys(cols).join(' '))

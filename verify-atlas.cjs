const {buildSync}=require('esbuild')
const assert=require('node:assert/strict')
const {renderToStaticMarkup}=require('react-dom/server')
const {createElement}=require('react')
const result=buildSync({stdin:{contents:`
 export {Atlas,Api,runtimeExample} from './src/study/Atlas'
 export {lessons} from './src/study/lessons'
 export {Revision} from './src/study/Revision'
 export {nameCase,loginCase} from './src/study/detail/Walkthrough'
 export {studyFlows} from './src/study/flows'
 export * from './src/study/guide'
 export {default as catalog} from './src/study/catalog.json'
`,resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',jsx:'automatic',packages:'external',loader:{'.css':'empty','.md':'text'},write:false})
const mod={}
new Function('module','require',result.outputFiles[0].text)(mod,id=>id.endsWith('.css')?{}:require(id))
const {Atlas,Api,lessons,studyFlows,db,contracts,model,explain,catalog}=mod.exports
global.location={hash:''}
const {runtimeExample}=mod.exports
assert.deepEqual(runtimeExample(5,240,true),{today:3,seconds:18000,alert:true})
assert.deepEqual(runtimeExample(5,240,false),{today:2,seconds:0,alert:false})
assert.equal(runtimeExample(4,240,true).alert,false)
assert.equal(runtimeExample(4,0,true).alert,false)
const {nameCase,loginCase}=mod.exports
assert.equal(nameCase('  NHÀ XANH ',false,true).exists,true)
assert.equal(nameCase('Nhà  Xanh',false,true).exists,false)
assert.equal(nameCase('Nhà Xanh',false,false).exists,false)
assert.equal(nameCase(' BẾP ',true,true).exists,true)
assert.equal(nameCase('AB',false,true).form,false)
assert.equal(nameCase('AB',false,true).dto,true)
assert.equal(nameCase('   ',true,true).dto,false)
assert.equal(loginCase(false,true,true),'AUTH_INVALID_CREDENTIALS')
assert.equal(loginCase(true,false,false),'AUTH_INVALID_CREDENTIALS')
assert.equal(loginCase(true,true,false),'AUTH_ACCOUNT_LOCKED')
assert.equal(loginCase(true,true,true),'HTTP 201')
const missing=new Set()
for(const flow of studyFlows){
 const html=renderToStaticMarkup(createElement(Atlas,{flow,darkMode:false}))
 assert.ok(html.includes('Tra cứu CSDL'))
 const revision=renderToStaticMarkup(createElement(mod.exports.Revision,{flow,list:lessons.filter(a=>a.flow===flow.id)}))
 assert.ok(revision.includes('30 giây'))
}
for(const [t,cols] of Object.entries(db))for(const [k,col] of Object.entries(cols)){
 if(col.ref)assert.ok(db[col.ref],t+'.'+k)
 if(explain(k,t).startsWith('Xem kiểu'))missing.add(t+'.'+k)
}
for(const a of lessons){
 assert.ok(a.steps?.length>=3,a.service)
 for(const detail of a.steps)assert.equal(detail.split(' • ').length,2,detail)
 const html=renderToStaticMarkup(createElement(Api,{a,open:()=>{}}))
 assert.ok(html.includes(a.steps[0].split(' • ')[0]),a.service)
 assert.ok(html.includes(a.route),a.route)
 for(const t of a.tables.filter(Boolean))assert.ok(db[t],t)
 if(a.client!=='Portal')assert.ok(catalog.traces[a.service],a.service)
 if(!['void','UUID','string'].includes(a.output))assert.ok(contracts[model(a)],a.output)
 for(const s of a.spots)assert.ok(contracts[model(a)][s.split(':')[0]],s)
 for(const k of Object.keys(contracts[model(a)]||{}))if(explain(k).startsWith('Xem kiểu'))missing.add(k)
}
console.log('Flows',studyFlows.length,'lessons',lessons.length,'routes',new Set(lessons.map(a=>a.route)).size,'tables',Object.keys(db).length,'missing',Array.from(missing))
assert.equal(missing.size,0)

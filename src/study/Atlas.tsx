import { useState, useRef, useEffect } from 'react'
import { Database, Workflow, GraduationCap, BookOpen, ArrowRight, Search } from 'lucide-react'
import { StudyFlowView } from './StudyFlowView'
import { studyFlows, type StudyFlow } from './flows'
import { DEFAULT_TABLES } from '../data/defaultDatabaseSchema'
import { db, contracts, explain, important, model, questions, snake, tableNames } from './guide'
import { lessons, type Lesson } from './lessons'
import catalog from './catalog.json'
import {Revision} from './Revision'
import {Walkthrough} from './detail/Walkthrough'
import './atlas.css'

const modes=['Giao diện & API','Tra cứu CSDL','Luyện bảo vệ','Bài đọc cũ']
const icons=[Workflow,Database,GraduationCap,BookOpen]
const normalize=(s:string)=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f_ ]/g,'').replace(/đ/g,'d')
const tables=Object.keys(db)
const total=tables.reduce((n,t)=>n+Object.keys(db[t]).length,0)
const label=(t:string)=>tableNames[t]||DEFAULT_TABLES[t]?.vietnameseName
const title=(id:string)=>studyFlows.find(f=>f.id===id)?.title
const legacy=()=>/\/(backend|frontend|step)/.test(location.hash)
const sources:Record<string,string[]>={
 current_on_duration_seconds:['action_logs.created_at','action_logs.command_payload','controllers.is_online'],
 is_over_runtime_alert:['devices.max_on_minutes','controllers.is_online','action_logs.created_at'],
 effective_watts:['devices.power_override_watts','devices.attributes','device_templates.rated_power_watts'],
 formatted_runtime:['daily_energy_usage.runtime_seconds','action_logs.created_at'],
 total_runtime_seconds:['daily_energy_usage.runtime_seconds'],auto_runtime_percentage:['daily_energy_usage.auto_runtime_seconds','daily_energy_usage.runtime_seconds'],
 manual_runtime_seconds:['daily_energy_usage.runtime_seconds','daily_energy_usage.auto_runtime_seconds'],
 device_name:['devices.name'],space_name:['spaces.name'],spaces_count:['spaces.system_id'],controllers_count:['controllers.space_id'],devices_count:['devices.space_id'],
 role:['users.role_id','roles.name'],is_locked:['users.status'],unread_count:['notifications.read_at'],snapshot_at:['notifications.received_at'],linked:['telegram_links.chat_id'],
 online_gateways:['controllers.is_online'],today_energy_kwh:['daily_energy_usage.total_kwh'],today_cost_vnd:['daily_energy_usage.estimated_cost']
}
function links(a:Lesson,k:string){
 const field=snake(k)
 return sources[field]||a.tables.filter(t=>db[t]?.[field]).map(t=>t+'.'+field)
}
function Fields({name}:{name:string}){
 return <div className="at-tags">{Object.entries(contracts[name]||{}).map(([k,v])=><code key={k}>{k} · {v}</code>)}</div>
}
export function Api({a,open}:{a:Lesson;open:(t:string,k?:string)=>void}){
 const spots=a.spots.map(s=>s.split(':'))
 const fields=Object.keys(contracts[model(a)]||{})
 const [key,set]=useState(a.flow==='energy'&&model(a)==='DeviceUsage'?'current_on_duration_seconds':spots[0]?.[0]||fields[0])
 const trace=catalog.traces[a.service] as {file:string;calls:string[];errors:string[]}
 const local=a.client==='Portal'
 const mqtt=a.route.startsWith('MQTT')
 const index=spots.findIndex(s=>s[0]===key)
 const refs:string[]=catalog.uses[a.flow]?.[key]||[]
 const [service,method]=a.service.split('.')
 const controller=a.flow==='notifications'?'Notification':service==='User'?(a.route.includes('/admin/')?'AdminUser':'UserProfile'):service
 return <div className="at-stack">
 <article>
 <small>{local?'ESP32 · HTTP trong mạng LAN':mqtt?'MQTT · Đồng bộ hai chiều':a.client==='—'?'Backend · API bổ sung':(a.flow==='firmware'?'ESP32 · ':'Frontend · ')+a.client+'()'}</small>
 <h2>{a.title}</h2><code className="at-route">{a.route}</code>
 {spots.length>0&&<div className="at-preview">
 <small>Màn hình minh họa · Chọn số để xem dữ liệu</small>
 <div className="at-tiles">{spots.map(([k,l,v],i)=><button key={k} aria-pressed={key===k} onClick={()=>set(k)}><i>{i+1}</i>{l}<strong>{v}</strong></button>)}</div>
 </div>}
 <h3>Đầu vào</h3>
 {contracts[a.input]?<><small>{a.input.startsWith('Get')?'Query':'JSON'} · {a.input}</small><Fields name={a.input}/></>:<p>{a.input||'Không cần thêm tham số ngoài đường dẫn.'}</p>}
 <h3>Phản hồi · {a.output}</h3>
 <p>{a.output==='void'?'Không có dữ liệu nghiệp vụ trả về.':mqtt?'SYNC_ACK gửi trên cùng kênh MQTT.':local?'JSON trực tiếp từ gateway.':a.output.endsWith('page')?'data.content[] chứa từng dòng. page, size, totalElements và totalPages mô tả phân trang.':'Đọc data trong phản hồi thành công. '+(a.client==='—'||a.flow==='firmware'?'':'Các tên dưới đây theo kiểu frontend.')}</p>
 {fields.length>0&&<>
 <div className="at-tags">{fields.map(k=>{
 const i=spots.findIndex(s=>s[0]===k)
 return <button key={k} aria-pressed={k===key} onClick={()=>set(k)}>{i>=0&&<i>{i+1}</i>}{k}</button>})}</div>
 <section className="at-focus" aria-live="polite"><small>{index>=0?'Điểm '+(index+1)+' · '+spots[index][1]:'Trường dữ liệu'}</small>
 <h3>{key} <small>{contracts[model(a)][key]}</small></h3><p>{explain(key)}</p>
 {['UserSummary','DashboardWidget','NotificationItem'].filter(n=>contracts[model(a)][key]?.includes(n)).map(n=><Fields name={n} key={n}/>)}
 <div className="at-tags">{links(a,key).map(s=><button key={s} onClick={()=>open(s.split('.')[0],s.split('.')[1])}><Database size={13}/>{s}</button>)}</div>
 {refs.length>0&&<details><summary>Vị trí cùng tên trong frontend</summary>{refs.map((r,i)=><code key={i}>{r}</code>)}</details>}
 </section></>}
 </article>
 <article><small>Truy vết nghiệp vụ</small><h2>Từ yêu cầu đến kết quả</h2>
 <div className="at-path">{local?'lan_portal_html.h → lan_server.cpp':mqtt?'BulkSyncEngine → MqttSyncEventListener → EdgeSyncServiceImpl':(a.client==='—'?'':a.client+' → ')+controller+'Controller → '+service+'ServiceImpl'}<b>.{method}()</b></div>
 <Walkthrough lesson={a}/>
 {trace&&<details><summary>Hàm được gọi và nhánh lỗi trong service</summary><code>{trace.file}</code>
 {trace.calls.map(c=><code key={c}>↳ {c}()</code>)}{trace.errors.map(e=><code key={e}>⚠ {e}</code>)}<small>Trích các lời gọi trực tiếp. Tùy nhánh, một số hàm có thể không chạy.</small></details>}
 {a.tables[0]&&<><h3>{local?'Bảng liên quan khi đồng bộ':'Bảng liên quan'}</h3><div className="at-tags">{a.tables.map(t=><button key={t} onClick={()=>open(t)}>{t} ↗</button>)}</div></>}
 </article>
 {model(a)==='DeviceUsage'&&<Lab/>}
 </div>
}
export function runtimeExample(hours:number,limit:number,online:boolean){
 const today=Math.max(0,Math.min(hours,3)-(online?0:1))
 const seconds=online?hours*3600:0
 return {today,seconds,alert:limit>0&&seconds>limit*60}
}
function Lab(){
 const [hours,setHours]=useState(5),[limit,setLimit]=useState(240),[online,toggle]=useState(true)
 const {today,seconds,alert}=runtimeExample(hours,limit,online)
 return <article><small>Mô phỏng · Một lần bật, chưa có OFF</small><h2>Qua nửa đêm, điều gì đổi?</h2>
 <p>Hiện tại là 03:00. Đèn 20 W, đơn giá 2.500 đ/kWh. Giả sử biết chính xác mốc ON.</p>
 <label>Đã bật {hours} giờ<input type="range" min="1" max="12" value={hours} onChange={e=>setHours(+e.target.value)}/></label>
 <div className="at-line"><div style={{width:hours/12*100+'%'}}/></div>
 <div className="at-axis"><span>15:00 hôm qua</span><span>00:00</span><span>03:00</span></div>
 <label>Ngưỡng {limit} phút<input type="range" min="0" max="720" step="30" value={limit} onChange={e=>setLimit(+e.target.value)}/></label>
 <label><input type="checkbox" checked={online} onChange={e=>toggle(e.target.checked)}/> Gateway online</label>
 <div className="at-focus"><b>{alert?'Cảnh báo quên tắt':'Chưa cảnh báo'}</b>
 <p>runtime_seconds hôm nay = {today*3600} s<br/>current_on_duration_seconds = {seconds} s</p>
 <p>{online?'Chuỗi ON giữ mốc bật. Chỉ cảnh báo khi vượt ngưỡng dương.':'Giả sử last_active lúc 02:00. Gateway offline nên dừng cộng ở 02:00, không xác nhận còn bật. Khi thiếu last_active, nhánh này dùng thời điểm hiện tại.'}</p>
 <strong>{today} giờ × 20 W ÷ 1.000 = {(today*.02).toFixed(2)} kWh · {today*50} đ</strong></div></article>
}
export function Atlas({flow,darkMode}:{flow:StudyFlow;darkMode:boolean}){
 const list=lessons.filter(a=>a.flow===flow.id)
 const [mode,change]=useState(legacy()?3:0)
 const [api,select]=useState(list[0])
 const [table,setTable]=useState(api.tables[0])
 const [field,setField]=useState('')
 const [q,query]=useState('')
 const [only,filter]=useState(false)
 const root=useRef<HTMLDivElement>(null)
 useEffect(()=>{const sync=()=>change(legacy()?3:0);window.addEventListener('hashchange',sync);return()=>window.removeEventListener('hashchange',sync)},[])
 function go(i:number){
  query('');filter(false);change(i)
  root.current?.closest('main')?.scrollTo({top:0})
 }
 function open(t:string,k=''){setTable(t);setField(k);go(1)}
 const match=(s:string)=>normalize(s).includes(normalize(q))
 const focus=(t:string,k:string)=>important(flow.id,t,k)
 const cols=(t:string)=>Object.keys(db[t]).filter(k=>(!only||focus(t,k))&&(match(t+' '+label(t))||match(k+' '+explain(k,t))))
 const visible=tables.filter(t=>cols(t).length).sort((a,b)=>Number(cols(b).some(k=>focus(b,k)))-Number(cols(a).some(k=>focus(a,k))))
 const t=visible.includes(table)?table:visible[0]
 const keys=t?cols(t):[]
 const k=keys.includes(field)?field:keys.find(x=>focus(t,x))||keys[0]
 const col=db[t]?.[k]
 const related=studyFlows.filter(f=>important(f.id,t,k))
 const found=list.filter(a=>match([a.title,a.route,a.service,a.client,...a.tables,...Object.keys(contracts[model(a)]||{}),...a.steps].join(' ')))
 const selected=found.includes(api)?api:found[0]
 const qs=questions[flow.id]
 return <div className={'study-flow study-flow--'+flow.id} ref={root}>
 <div className="atlas">
 {mode!==3&&<header className="at-head"><small>ÔN BẢO VỆ　 /　 {flow.code}</small><h1>{flow.title}</h1>
 <p>{list.length} API　 ·　 {tables.length} bảng　 ·　 {total} cột dữ liệu</p></header>}
 <nav>{modes.map((m,i)=>{const Icon=icons[i];return <button key={m} aria-pressed={i===mode} onClick={()=>go(i)}><Icon size={17}/>{m}</button>})}</nav>
 {mode<2&&<div className="at-grid">
 <aside><label className="at-search"><Search size={17}/><input aria-label="Tìm trong luồng" placeholder={mode?'Tìm bảng, cột, ý nghĩa…':'Tìm API, trường, hàm…'} value={q} onChange={e=>query(e.target.value)}/></label>
 {mode===1&&<label><input type="checkbox" checked={only} onChange={e=>filter(e.target.checked)}/> Chỉ cột trọng tâm</label>}
 <div className="at-list">{mode===0?found.map(a=><button key={a.route} aria-pressed={selected===a} onClick={()=>{select(a);go(0)}}><small>{a.route.split(' ')[0]}</small>{a.title}</button>):visible.map(n=><button key={n} aria-pressed={t===n} onClick={()=>{setTable(n);setField('');root.current?.closest('main')?.scrollTo({top:0})}}>{cols(n).some(x=>focus(n,x))&&<em/>}{n}<small>{cols(n).length}</small></button>)}</div></aside>
 {mode===0&&selected?<Api key={selected.route} a={selected} open={open}/>:mode===1&&col?<div className="at-stack">
 <article><small>PostgreSQL · Flyway</small><h2>{t}</h2><p>{label(t)} · Chấm đỏ đánh dấu cột trọng tâm của luồng này.</p>
 <section className="at-focus"><small>{col.pk?'PK · ':''}{col.type} · {col.required?'Bắt buộc':'Có thể null'}</small><h2>{k}</h2><p>{explain(k,t)}</p>
 <div className="at-tags">{col.ref&&db[col.ref]&&<button onClick={()=>open(col.ref,'id')}>FK → {col.ref}</button>}{related.map(f=><a href={'#study-'+f.id} key={f.id}>{title(f.id)}</a>)}</div>
 <code>{col.file}</code></section>
 <div className="at-cols">{keys.map(x=><button key={x} aria-pressed={x===k} onClick={()=>{setField(x);root.current?.querySelector('.at-focus')?.scrollIntoView({block:'nearest'})}}>{focus(t,x)&&<em/>}<b>{x}</b><small>{db[t][x].type} {db[t][x].pk?'PK':db[t][x].ref?'FK':''}</small></button>)}</div>
 </article>
 <article><h3>API liên quan đến bảng trong luồng</h3><div className="at-tags">{list.filter(a=>a.tables.includes(t)).map(a=><button key={a.route} onClick={()=>{select(a);go(0)}}>{a.title}<ArrowRight size={13}/></button>)}
 {!list.some(a=>a.tables.includes(t))&&<p>Chưa gắn API trực tiếp cho bảng này trong luồng.</p>}</div></article></div>:<article>Không tìm thấy kết quả. Hãy thử từ khóa khác.</article>}
 </div>}
 {mode===2&&<div className="at-stack"><Revision flow={flow} list={list} choose={a=>{select(a);go(0)}}/><article><small>Tự kiểm tra · Trả lời trước khi mở đáp án</small><h2>Hội đồng có thể hỏi gì?</h2>{[0,2].map(i=><details key={i}><summary>{qs[i]}</summary><p>{qs[i+1]}</p></details>)}</article>
 {flow.id==='energy'&&<Lab/>}
 <article><h2>Tập trình bày từng API</h2><p>Nêu đầu vào, điều kiện kiểm tra, dữ liệu nguồn và kết quả hiển thị.</p>{list.map(a=><details key={a.route}><summary>{a.title}</summary><code>{a.route}</code>{a.steps.map(s=><p key={s}>{s}</p>)}<button onClick={()=>{select(a);go(0)}}>Mở sơ đồ API →</button></details>)}</article></div>}
 </div>
 {mode===3&&<StudyFlowView flow={flow} darkMode={darkMode}/>}
 </div>
}

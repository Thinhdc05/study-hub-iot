import {useRef,useState} from 'react'
import type {Lesson} from '../lessons'

export function nameCase(value:string,room:boolean,same:boolean){
 const trimmed=value.trim()
 const form=trimmed.length>=(room?2:3)&&trimmed.length<=(room?50:100)
 const dto=!!trimmed&&value.length<=255
 const exists=same&&trimmed.toLowerCase()===(room?'bếp':'nhà xanh')
 return {trimmed,form,dto,exists}
}

function NameLab({room}:{room:boolean}){
 const [value,edit]=useState(room?'  BẾP  ':'  NHÀ XANH  ')
 const [same,toggle]=useState(true)
 const {trimmed,form,dto,exists}=nameCase(value,room,same)
 const noun=room?'phòng':'hệ thống'
 return <section className="at-focus at-try">
 <small>Thử điều kiện · Dữ liệu giả lập</small>
 <h3>{room?'Nhà A đã có phòng “Bếp”':'Chủ A đã có hệ thống “Nhà Xanh”'}</h3>
 <label>Tên {noun}<input type="text" value={value} onChange={e=>edit(e.target.value)}/></label>
 <label><input type="checkbox" checked={same} onChange={e=>toggle(e.target.checked)}/>{room?'Tạo trong nhà A':'Tạo cho chủ A'} · bỏ chọn để thử {room?'nhà B':'chủ B'} chưa có dữ liệu</label>
 <div className="at-tags">{(room?['BẾP','B','Bếp nhỏ']:['NHÀ XANH','Nhà  Xanh','AB','Nhà mới']).map(v=><button key={v} onClick={()=>edit(v)}>{v}</button>)}</div>
 <div aria-live="polite">
 <code>trim() → {JSON.stringify(trimmed)} · {trimmed.length} ký tự</code>
 <p><b>1. Form</b>　{form?'Qua':'Chặn'} · yêu cầu {room?'2–50':'3–100'} ký tự sau trim.</p>
 <p><b>2. DTO nếu gửi trực tiếp</b>　{dto?'Qua':'Chặn'} · tên không được trắng và tối đa 255 ký tự.</p>
 <p><b>3. Service</b>　{!dto?'Không chạy vì DTO bị chặn.':exists?(room?'SPACE':'SYSTEM')+'_NAME_ALREADY_EXISTS · dừng trước save.':'Không trùng trong phạm vi này, tiếp tục các điều kiện khác.'}</p>
 {!form&&dto&&<p>Luồng từ form dừng ở bước 1. Hai bước sau chỉ minh họa nếu gọi API trực tiếp.</p>}
 </div></section>
}

export function loginCase(found:boolean,match:boolean,active:boolean){
 if(!found||!match)return 'AUTH_INVALID_CREDENTIALS'
 return active?'HTTP 201':'AUTH_ACCOUNT_LOCKED'
}
function LoginLab(){
 const [found,setFound]=useState(true)
 const [match,setMatch]=useState(false)
 const [active,setActive]=useState(false)
 return <section className="at-focus at-try">
 <small>Thử điều kiện · Giả sử DTO hợp lệ</small><h3>Sai mật khẩu và tài khoản bị khóa, lỗi nào về trước?</h3>
 <label><input type="checkbox" checked={found} onChange={e=>setFound(e.target.checked)}/>Tìm thấy username</label>
 <label><input type="checkbox" disabled={!found} checked={match} onChange={e=>setMatch(e.target.checked)}/>Mật khẩu khớp</label>
 <label><input type="checkbox" disabled={!found} checked={active} onChange={e=>setActive(e.target.checked)}/>Tài khoản ACTIVE</label>
 <div aria-live="polite"><code>findByUsername → {!found?'rỗng':!match?'matches = false':!active?'matches = true → requireActive thất bại':'matches = true → ACTIVE → tạo JWT → lưu jti'}</code>
 <b>{loginCase(found,match,active)}</b>
 <p>{!found?'Không có user nên không gọi matches.':!match?'Không qua bộ lọc mật khẩu nên chưa xét trạng thái.':!active?'Mật khẩu đúng mới đi tới bước kiểm tra trạng thái.':'Đủ điều kiện cấp token nếu quá trình ký và lưu thành công.'}</p></div>
 </section>
}

function Highlight({body}:{body:string}){
 return <>{body.split(/(\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b|\b[a-zA-Z]+(?:\.[a-zA-Z]+)*[a-z][A-Z][a-zA-Z]+\b|\b[a-z]+(?:_[a-z]+)+\b)/g).map((part,i)=>i%2?<span key={i} className={/^[A-Z]+_/.test(part)?'at-constant':'at-symbol'}>{part}</span>:part)}</>
}

export function Walkthrough({lesson}:{lesson:Lesson}){
 const nodes=useRef<(HTMLDivElement|null)[]>([])
 const [selected,select]=useState(-1)
 const sections=lesson.steps.map(s=>s.split(' • '))
 return <>
 {lesson.service==='Auth.login'&&<LoginLab/>}
 {['Space.create','System.create'].includes(lesson.service)&&<NameLab room={lesson.service==='Space.create'}/>}
 <div className="at-jumps"><small>{sections.length} bước · Chọn mục để đọc ngay</small>
 <div className="at-tags">{sections.map(([t],i)=><button key={i} aria-pressed={selected===i} onClick={()=>{
   select(i)
   nodes.current[i]?.scrollIntoView({block:'start'})
   nodes.current[i]?.focus({preventScroll:true})
 }}>{i+1}. {t}</button>)}</div></div>
 {sections.map(([heading,body],i)=><div className="at-step at-deep" tabIndex={-1} key={i} ref={el=>{nodes.current[i]=el}}>
 <i>{i+1}</i><div><h3>{heading}</h3><p><Highlight body={body}/></p></div>
 </div>)}
 </>
}

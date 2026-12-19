import {useEffect,useState} from 'react'

const labels={BOT:'自动回复',WAITING:'等待接管',HUMAN:'人工服务'}
const senders={BUYER:'买家',BOT:'客服助手',MERCHANT:'商家'}
type Row={id:string,state:keyof typeof labels,product:number,latest:string}
type Thread=Row&{sources?:{version:number,copyId:string,state:string,selectionId?:string}[],
  messages:{id:number,sender:keyof typeof senders,body:string,evidence?:string}[]}

export default function Inbox({close,expired,waiting}:{waiting:boolean,close:()=>void,expired:()=>void}) {
  const [rows,list]=useState<Row[]>([])
  const [page,setPage]=useState(0)
  const [active,select]=useState<Thread>()
  const [busy,setBusy]=useState(false)
  const [error,notify]=useState('')
  const [text,setText]=useState('')
  const [id,newId]=useState(()=>crypto.randomUUID())

  async function api(path:string,body?:unknown) {
    const response=await fetch('/api/admin/support'+path,{method:body?'POST':'GET',
      headers:{'Content-Type':'application/json','X-Shop-Request':'1'},body:JSON.stringify(body)})
    if(response.status===401) expired()
    if(!response.ok) throw Error()
    return response.json()
  }
  async function load(index=page,key=active?.id,action='',body?:unknown) {
    setBusy(true)
    notify('')
    try {
      if(key) {
        const thread=await api('/'+key+action,body)
        if(key!==active?.id||action==='/reply') {setText('');newId(crypto.randomUUID())}
        select({...thread,sources:thread.sources??active?.sources})
      }
      const result:Row[]=await api('?page='+index)
      list(result)
      if(!key&&waiting&&result[0]?.state==='WAITING')select(await api('/'+result[0].id))
      setPage(index)
    } catch {notify('连接异常，请刷新会话核对发送结果。')}
    finally {setBusy(false)}
  }
  useEffect(()=>{void load()},[])
  return <div>
    <header><h2>会话记录</h2><button onClick={close}>返回管理</button></header>
    <p role="status">{busy?'正在同步…':error}</p>
    <fieldset className="desk" disabled={busy}>
      <aside>
        <button onClick={()=>load()}>刷新会话</button>
        {rows.map(row=><button className="row" key={row.id} data-thread={row.id} aria-pressed={active?.id===row.id}
          onClick={()=>load(page,row.id)}>商品 #{row.product} · {labels[row.state]}
          <small>{row.latest.slice(0,60)}</small></button>)}
        {!busy&&!rows.length&&<p>暂无会话</p>}
        <nav><button disabled={!page} onClick={()=>load(page-1)}>上一页</button>
          <button disabled={rows.length<25} onClick={()=>load(page+1)}>下一页</button></nav>
      </aside>
      <section style={{overflowWrap:'anywhere'}}>
        {!active?<h2>选择会话查看消息</h2>:<>
          <h2>商品 #{active.product} · {labels[active.state]}</h2>
          <details><summary>会话与商品来源</summary><small>会话 {active.id} · 客服只读查询</small>
          {active.sources?.map(s=><p key={s.version}>版本 {s.version} · 文案 {s.copyId} · {s.state==='APPROVED'?'审核通过':'未审核'}
            <small>选品 {s.selectionId||'历史记录未关联'}</small></p>)}
          </details>
          {active.messages.map(m=><p key={m.id}><b>{senders[m.sender]}</b>　{m.body}
            {m.evidence&&<small>{m.evidence.replace('Merchant note','商家说明').replace('Product description','商品描述').replace('Product title','商品标题').replace('Product ','商品 ').replace(' · v',' · 版本 ')}</small>}</p>)}
          {active.state!=='HUMAN'?<button onClick={()=>load(page,active.id,'/claim',{})}>接管会话</button>:
            <form onSubmit={e=>{e.preventDefault();void load(page,active.id,'/reply',{id,text})}}>
              <label>英文回复<textarea required maxLength={600} value={text}
                onChange={e=>{setText(e.target.value);newId(crypto.randomUUID())}}/></label>
              <button disabled={!text.trim()}>发送回复</button>
            </form>}
        </>}
      </section>
    </fieldset>
  </div>
}

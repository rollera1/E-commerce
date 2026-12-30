import {useEffect,useState,useRef} from 'react'

const labels:Record<string,string>={PENDING:'待付款',PAID:'已付款',SHIPPED:'已发货',COMPLETED:'已完成',EXPIRED:'已超时',CANCELLED:'已取消'}
export const orderLabel=(status:string)=>labels[status]??status

type Thread={state:string,messages:{id:number,sender:string,body:string,evidence?:string}[]}
type Props={product:number,title:string,price:string,multiple:boolean,back:()=>void,api:(path:string,method?:string,data?:unknown)=>Promise<Thread>}

export function OrderHelp({id,api}:{id:number,api:(path:string)=>Promise<{status:string,tracking?:string}>}) {
  const [message,show]=useState('')
  const [busy,pending]=useState(false)
  return <div><button disabled={busy} onClick={async()=>{
    pending(true)
    try {
      const order=await api('/api/buyer/support/orders/'+id)
      show('订单 #'+id+ '：'+orderLabel(order.status)+'。'+
        (order.tracking?'物流单号：'+order.tracking+'.':'暂无物流单号。'))
    } catch {show('暂时无法获取订单信息。')}
    finally {pending(false)}
  }}>查询订单进度</button>
    {message&&<p role="status">{message}</p>}</div>
}

export default function Support({product,title,price,multiple,api,back}:Props) {
  const [thread,setThread]=useState<Thread>()
  const [sending,pending]=useState('')
  const [failed,fail]=useState(false)
  const [offline,disconnect]=useState(false)
  const [text,setText]=useState('')
  const [id,newId]=useState(()=>crypto.randomUUID())
  const [retry,reload]=useState(0)
  const list=useRef<HTMLDivElement>(null)
  const input=useRef<HTMLTextAreaElement>(null)
  const follow=useRef(true)
  const [unread,flag]=useState(false)
  const path='/api/buyer/support/'+product
  const human=thread && thread.state!=='BOT'
  const last=thread?.messages.at(-1)?.id
  const locked=!!sending||!thread
  useEffect(()=>{
    const prior=document.title
    document.title='商品客服 · '+title
    document.getElementById('chatTitle')?.focus()
    return ()=>{document.title=prior}
  },[title])
  useEffect(()=>{
    if(sending||failed)return
    let active=true
    let timer:ReturnType<typeof setTimeout>
    let running=false
    async function poll(){
      if(!active||running||document.hidden)return
      clearTimeout(timer)
      running=true
      let delay=2500
      try{
        const next=await api(path)
        if(!active)return
        setThread(next)
        disconnect(false)
        if(next.state==='BOT')delay=12000
      }catch{if(active)disconnect(true);delay=5000}
      finally{running=false}
      if(active)timer=setTimeout(poll,delay)
    }
    document.addEventListener('visibilitychange',poll)
    if(!thread||offline)void poll()
    else timer=setTimeout(poll,human?2500:12000)
    return ()=>{
      active=false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange',poll)
    }
  },[product,sending,failed,retry])
  function bottom(){
    const box=list.current
    if(box)box.scrollTop=box.scrollHeight
    follow.current=true
    flag(false)
  }
  useEffect(()=>{if(follow.current)bottom();else flag(true)},[last,sending,human])
  async function send(value:string,request=id){
    const question=value.trim()
    if(!question||locked)return
    follow.current=true
    pending(question)
    fail(false)
    setText('')
    try{
      setThread(await api(path,'POST',{id:request,text:question}))
      disconnect(false)
      newId(crypto.randomUUID())
    }catch{
      setText(question)
      newId(request)
      fail(true)
    }finally{
      pending('')
      if(matchMedia('(pointer:fine)').matches)requestAnimationFrame(()=>input.current?.focus())
    }
  }
  return <main className="chatPage">
    <div className="chatBar">
      <button onClick={back}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>返回商品</button>
      <span className="brand"><i aria-hidden="true"/>Field Supply</span>
    </div>
    <div className="chatLayout">
      <aside className="chatProduct">
        <img src={'/api/store/products/'+product+'/image'} alt=""/>
        <div><h2>{title}</h2><strong>{price}{multiple?' 起':''}</strong></div>
        <button onClick={back}>查看商品</button>
      </aside>
      <div className="chatRoom">
        <div className="chatHeading">
          <span className="chatMark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 18a9 9 0 1 1 4 2l-6 1zM8 10h8m-8 4h5"/></svg></span>
          <div><h1 tabIndex={-1} id="chatTitle">商品客服</h1>
            <div role="status">{offline?'正在重新连接…':!thread?'正在加载会话…':human?
              thread.state==='WAITING'?'等待人工客服接入':'人工客服已接入':'智能客服'}</div>
          </div>
          {offline&&!failed&&<button onClick={()=>reload(retry+1)}>重试</button>}
        </div>
        <div className="chatLog" role="log" aria-label="对话记录" ref={list} tabIndex={0}
          onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<60;if(follow.current)flag(false)}}>
          {thread&&!thread.messages.length&&<>
            <div className="bubble">你好！想了解这件商品的哪些信息？提供订单号也可以查询订单进度。</div>
            {!sending&&!text&&<div className="quickAsk">{[['More details','了解详情'],['Where is my order?','查询订单进度'],['Talk to a human','转人工客服']].map(([q,label])=>
              <button key={q} onClick={()=>void send(q,crypto.randomUUID())}>{label}</button>)}</div>}
          </>}
          {thread?.messages.map(m=><div key={m.id} className={'turn '+m.sender}>
            <small>{m.sender==='BUYER'?'我':m.sender==='BOT'?'智能客服':'人工客服'}</small>
            <p className="bubble">{m.body}{m.evidence&&<small>来源： {m.evidence}</small>}</p>
          </div>)}
          {sending&&<><div className="turn BUYER"><small>我</small><p className="bubble">{sending}</p></div>
            <div className="checking">{human?'发送中…':'正在查询…'}</div></>}
          {human&&<div className="handoff">人工客服的回复会自动显示在这里。</div>}
        </div>
        {unread&&<button className="latest" onClick={bottom}>新消息 ↓</button>}
        <div className="chatBottom">
          {failed&&<div role="alert">尚未确认送达，请重新发送。</div>}
          <form onSubmit={e=>{e.preventDefault();void send(text)}}>
            <textarea ref={input} rows={1} placeholder="咨询商品或输入订单号，例如 #123" aria-label="你的问题"
              maxLength={600} disabled={locked} value={text} onKeyDown={e=>{
                if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send(text)}
              }} onChange={e=>{setText(e.target.value);newId(crypto.randomUUID());fail(false)}}/>
            <button disabled={locked||!text.trim()} aria-label="发送" className="solid">发送
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 12h16m-7-7 7 7-7 7"/></svg></button>
          </form>
          <small>{text.length>500?text.length+' / 600':'请勿发送支付信息或密码。'}</small>
        </div>
      </div>
    </div>
  </main>
}

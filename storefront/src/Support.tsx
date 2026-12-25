import {useEffect,useState,useRef} from 'react'

type Thread={state:string,messages:{id:number,sender:string,body:string,evidence?:string}[]}
type Props={product:number,title:string,price:string,multiple:boolean,back:()=>void,api:(path:string,method?:string,data?:unknown)=>Promise<Thread>}

export function OrderHelp({id,api}:{id:number,api:(path:string)=>Promise<{status:string,tracking?:string}>}) {
  const [message,show]=useState('')
  const [busy,pending]=useState(false)
  return <div><button disabled={busy} onClick={async()=>{
    pending(true)
    try {
      const order=await api('/api/buyer/support/orders/'+id)
      show('Order #'+id+' is '+order.status.toLowerCase()+'. '+
        (order.tracking?'Tracking number: '+order.tracking+'.':'No tracking number is available yet.'))
    } catch {show('Order information is unavailable.')}
    finally {pending(false)}
  }}>Where is my order?</button>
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
    document.title='Product support · '+title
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
      <button onClick={back}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>Back to item</button>
      <span className="brand"><i aria-hidden="true"/>Field Supply</span>
    </div>
    <div className="chatLayout">
      <aside className="chatProduct">
        <img src={'/api/store/products/'+product+'/image'} alt=""/>
        <div><h2>{title}</h2><strong>{multiple?'From ':''}{price}</strong></div>
        <button onClick={back}>View product</button>
      </aside>
      <div className="chatRoom">
        <div className="chatHeading">
          <span className="chatMark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 18a9 9 0 1 1 4 2l-6 1zM8 10h8m-8 4h5"/></svg></span>
          <div><h1 tabIndex={-1} id="chatTitle">Product support</h1>
            <div role="status">{offline?'Reconnecting…':!thread?'Loading conversation…':human?
              thread.state==='WAITING'?'Waiting for the store team':'Store team joined':'Product assistant'}</div>
          </div>
          {offline&&!failed&&<button onClick={()=>reload(retry+1)}>Retry</button>}
        </div>
        <div className="chatLog" role="log" aria-label="Messages" ref={list} tabIndex={0}
          onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<60;if(follow.current)flag(false)}}>
          {thread&&!thread.messages.length&&<>
            <div className="bubble">Hi! What would you like to know about this item? I can also check an order if you have its number.</div>
            {!sending&&!text&&<div className="quickAsk">{['More details','Where is my order?','Talk to a human'].map(q=>
              <button key={q} onClick={()=>void send(q,crypto.randomUUID())}>{q}</button>)}</div>}
          </>}
          {thread?.messages.map(m=><div key={m.id} className={'turn '+m.sender}>
            <small>{m.sender==='BUYER'?'You':m.sender==='BOT'?'Product assistant':'Store team'}</small>
            <p className="bubble">{m.body}{m.evidence&&<small>Source: {m.evidence}</small>}</p>
          </div>)}
          {sending&&<><div className="turn BUYER"><small>You</small><p className="bubble">{sending}</p></div>
            <div className="checking">{human?'Sending…':'Checking your question…'}</div></>}
          {human&&<div className="handoff">Store team replies appear here automatically.</div>}
        </div>
        {unread&&<button className="latest" onClick={bottom}>New messages ↓</button>}
        <div className="chatBottom">
          {failed&&<div role="alert">Delivery unconfirmed. Send again to retry.</div>}
          <form onSubmit={e=>{e.preventDefault();void send(text)}}>
            <textarea ref={input} rows={1} placeholder="Ask about this item or order #123" aria-label="Your question"
              maxLength={600} disabled={locked} value={text} onKeyDown={e=>{
                if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send(text)}
              }} onChange={e=>{setText(e.target.value);newId(crypto.randomUUID());fail(false)}}/>
            <button disabled={locked||!text.trim()} aria-label="Send" className="solid">Send
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 12h16m-7-7 7 7-7 7"/></svg></button>
          </form>
          <small>{text.length>500?text.length+' / 600':'For your privacy, leave out payment details and passwords.'}</small>
        </div>
      </div>
    </div>
  </main>
}

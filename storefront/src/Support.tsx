import {useEffect,useState} from 'react'

type Thread={state:string,messages:{id:number,sender:string,body:string,evidence?:string}[]}
type Props={product:number,api:(path:string,method?:string,data?:unknown)=>Promise<Thread>}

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

export default function Support({product,api}:Props) {
  const [thread,setThread]=useState<Thread>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [text,setText]=useState('')
  const [id,newId]=useState(()=>crypto.randomUUID())
  useEffect(()=>{
    if(!thread||thread.state==='BOT'||busy) return
    let active=true
    const poll=async()=>{
      try {
        const latest=await api('/api/buyer/support/'+product)
        if(active) {setThread(latest);setError('')}
      } catch {if(active) {setError('Reconnecting…');timer=setTimeout(poll,5000)}}
    }
    let timer=setTimeout(poll,5000)
    return ()=>{active=false;clearTimeout(timer)}
  },[thread,busy,product])
  async function update(send=false) {
    setBusy(true)
    setError('')
    try {
      const path='/api/buyer/support/'+product
      setThread(await api(path,send?'POST':'GET',send?{id,text}:undefined))
      if(send) {setText('');newId(crypto.randomUUID())}
    } catch {setError('Unable to update this conversation. Please try again.')}
    finally {setBusy(false)}
  }
  return <section className="support" aria-label="Product support">
    <button disabled={busy} onClick={()=>update()}>{thread?'Refresh messages':'Ask about this item'}</button>
    {thread&&<>
      <div aria-live="polite">{thread.messages.map(m=><p key={m.id}>
        <b>{m.sender==='BUYER'?'You':m.sender==='BOT'?'Product assistant':'Store team'}</b><br/>{m.body}
        {m.evidence&&<small>Source: {m.evidence}</small>}</p>)}</div>
      {thread.state!=='BOT'&&<p>Sent to the store team. Refresh to check for a reply.</p>}
      <form onSubmit={e=>{e.preventDefault();void update(true)}}>
        <label>Your question<input placeholder="Ask about this item or order #123" required maxLength={600} disabled={busy} value={text}
          onChange={e=>{setText(e.target.value);newId(crypto.randomUUID())}}/></label>
        <button disabled={busy||!text.trim()} className="solid">Send</button>
      </form>
    </>}
    <p role="status">{busy?'Checking…':error}</p>
  </section>
}

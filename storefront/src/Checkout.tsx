import {useState} from 'react'

export type Order = {id:number,totalMinor:number,status:string,tracking?:string}
type Address = {id:string,street:string,city:string,state:string,zip:string}
type Quote = {quote:string,totalMinor:number,shippingMinor:number,items:{sku:string,title:string,label:string,quantity:number,priceMinor:number}[]}
type Props = {
  version:number
  addresses:Address[]
  usd:(n:number)=>string
  api:(path:string,method?:string,data?:unknown)=>Promise<any>
  run:(work:()=>Promise<void>)=>Promise<void>
  done:()=>Promise<void>
  manage:()=>void
}

export default function Checkout({version,addresses,usd,api,run,done,manage}:Props) {
  const [addressId,choose]=useState(addresses[0]?.id)
  const [quote,show]=useState<Quote>()
  const [requestKey,renew]=useState(()=>crypto.randomUUID())

  return <section>
    <h2>模拟结算</h2>
    <p>仅供测试，不会实际扣款或发货。</p>
    {addresses.length ? <label>配送至
      <select value={addressId} onChange={e=>{choose(e.target.value);show(undefined)}}>
        {addresses.map(a=><option value={a.id} key={a.id}>{a.street}, {a.city}, {a.state} {a.zip}</option>)}
      </select></label> : <button onClick={manage}>添加收货地址</button>}
    {addressId && !quote && <button className="solid" onClick={()=>run(async()=>{
      show(await api('/api/buyer/quote','POST',{version,addressId}))
      renew(crypto.randomUUID())
    })}>核对订单</button>}
    {quote && <>
      {quote.items.map(i=><div key={i.sku} className="line">
        <span>{i.quantity} × {i.title} · {i.label}</span>{usd(i.quantity*i.priceMinor)}
      </div>)}
      <div className="line">美国境内运费 <span>{usd(quote.shippingMinor)}</span></div>
      <div className="line"><b>合计（美元）</b>{usd(quote.totalMinor)}</div>
      <button className="solid" onClick={()=>run(async()=>{
        await api('/api/buyer/orders','POST',{version,addressId,requestKey,quote:quote.quote})
        await done()
      })}>提交测试订单</button>
    </>}
  </section>
}

import {useEffect,useState} from 'react'

const status = {PENDING:'待付款',PAID:'已付款',SHIPPED:'已发货',COMPLETED:'已完成',EXPIRED:'已超时',CANCELLED:'已取消'}
type Order = {id:number,status:keyof typeof status,totalMinor:number,tracking?:string}

export default function Orders({expired,initial}:{expired:()=>void,initial:string}) {
  const [filter,choose]=useState(initial)
  const [page,move]=useState(0)
  const [items,setItems]=useState<Order[]>([])
  const [notice,message]=useState('')
  const [busy,pending]=useState(true)

  async function refresh(id?:number) {
    pending(true)
    message('')
    try {
      if (id) {
        const res=await fetch('/api/admin/orders/'+id+'/shipments',{method:'POST',headers:{'X-Shop-Request':'1'}})
        if (res.status===401) return expired()
        if (!res.ok) message('未能发货，请核对最新订单状态')
      }
      const res=await fetch('/api/admin/orders?status='+filter+'&page='+page)
      if (res.status===401) return expired()
      if (!res.ok) throw Error()
      setItems(await res.json())
    } catch {message('服务连接异常，请刷新订单')}
    finally {pending(false)}
  }

  useEffect(()=>{void refresh()},[filter,page])
  return <section><header><h2>测试订单</h2><select aria-label="订单状态" value={filter} disabled={busy} onChange={e=>{setItems([]);choose(e.target.value);move(0)}}>
      <option value="">全部状态</option>
      {Object.entries(status).map(([k,label])=><option key={k} value={k}>{label}</option>)}
    </select>
    <button className="plain" disabled={busy} onClick={()=>refresh()}>刷新订单</button></header>
    <p role="status">{notice}</p>
    {!items.length&&!busy&&<p>暂无订单</p>}
    {items.map(o=><div className="stock" key={o.id}>
      <b>订单 #{o.id}</b><span>USD {(o.totalMinor/100).toFixed(2)}</span><div><span className={'badge '+o.status}>{status[o.status]}</span></div>
      {o.status==='PAID'?<button disabled={busy} onClick={()=>refresh(o.id)}>模拟发货</button>:o.tracking}
    </div>)}
    {(page>0||items.length===100)&&<footer><button disabled={busy||!page} onClick={()=>move(page-1)}>上一页</button>第 {page+1} 页<button disabled={busy||items.length<100} onClick={()=>move(page+1)}>下一页</button></footer>}
  </section>
}

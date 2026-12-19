import OrderSummary,{type Receipt} from '../../OrderSummary'
import {useEffect,useState} from 'react'

const status = {PENDING:'待付款',PAID:'已付款',SHIPPED:'已发货',COMPLETED:'已完成',EXPIRED:'已超时',CANCELLED:'已取消'}
type Order = {id:number,status:keyof typeof status,totalMinor:number,tracking?:string}

export default function Orders({expired,initial}:{expired:()=>void,initial:string}) {
  const [filter,choose]=useState(initial)
  const [page,move]=useState(0)
  const [items,setItems]=useState<Order[]>([])
  const [notice,message]=useState('')
  const [number,search]=useState('')
  const [query,write]=useState('')
  const [detail,show]=useState<Receipt>()
  const [busy,pending]=useState(true)

  async function inspect(id:number) {
    show(undefined)
    if(detail?.id===id)return
    pending(true)
    message('')
    try {
      const res=await fetch('/api/admin/orders/'+id)
      if(res.status===401)return expired()
      if(!res.ok)throw Error()
      show(await res.json())
    } catch {message('订单详情读取失败，请重试')}
    finally {pending(false)}
  }

  async function refresh(id?:number) {
    pending(true)
    show(undefined)
    message('')
    try {
      if (id) {
        const res=await fetch('/api/admin/orders/'+id+'/shipments',{method:'POST',headers:{'X-Shop-Request':'1'}})
        if (res.status===401) return expired()
        if (!res.ok) message('未能发货，请核对最新订单状态')
      }
      const res=await fetch('/api/admin/orders?status='+filter+'&page='+page+(number?'&number='+number:''))
      if (res.status===401) return expired()
      if (!res.ok) throw Error()
      setItems(await res.json())
    } catch {message('服务连接异常，请刷新订单')}
    finally {pending(false)}
  }

  useEffect(()=>{void refresh()},[filter,page,number])
  return <section><header><h2>测试订单</h2><select aria-label="订单状态" value={filter} disabled={busy} onChange={e=>{setItems([]);choose(e.target.value);move(0)}}>
      <option value="">全部状态</option>
      {Object.entries(status).map(([k,label])=><option key={k} value={k}>{label}</option>)}
    </select>
    <button className="plain" disabled={busy} onClick={()=>refresh()}>刷新订单</button></header>
    <form className="order-lookup" onSubmit={e=>{
      e.preventDefault()
      const n=query.trim().replace(/^#/,'')
      if(n&&!/^[1-9][0-9]{0,14}$/.test(n)){message('请输入有效的订单号');return}
      if(number===n&&!page)void refresh()
      else {setItems([]);search(n);move(0)}
    }}>
      <input aria-label="订单号" placeholder="输入订单号，例如 #32" type="search" value={query} onChange={e=>write(e.target.value)}/>
      <button disabled={busy}>查找订单</button>
      {(number||filter)&&<button type="button" className="plain" disabled={busy} onClick={()=>{write('');search('');choose('');move(0)}}>清除筛选</button>}
    </form>
    <p role="status">{notice}</p>
    {!items.length&&!busy&&<p>{number||filter?'未找到符合条件的订单，请核对订单号和状态。':'暂无订单'}</p>}
    {items.map(o=><div className="stock" key={o.id}>
      <b>订单 #{o.id}</b><span>USD {(o.totalMinor/100).toFixed(2)}</span><div><span className={'badge '+o.status}>{status[o.status]}</span></div>
      <button className="plain" disabled={busy} aria-expanded={detail?.id===o.id} onClick={()=>inspect(o.id)}>
        {detail?.id===o.id?'收起详情':o.status==='PAID'?'核对并发货':'查看详情'}
      </button>
      {detail?.id===o.id&&<div className="order-info">
        <OrderSummary order={detail} merchant/>
        {o.status==='PAID'&&<footer>请核对商品和数量，模拟发货不会产生真实物流。
          <button disabled={busy} onClick={()=>refresh(o.id)}>模拟发货</button></footer>}
      </div>}
    </div>)}
    {(page>0||items.length===100)&&<footer><button disabled={busy||!page} onClick={()=>move(page-1)}>上一页</button>第 {page+1} 页<button disabled={busy||items.length<100} onClick={()=>move(page+1)}>下一页</button></footer>}
  </section>
}

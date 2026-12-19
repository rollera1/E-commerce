import './order-summary.css'

export type Receipt = {
  id:number, createdAt:string, totalMinor:number, shippingMinor:number, tracking?:string,
  items:{sku:string,title:string,label:string,quantity:number,priceMinor:number}[]
}

const money=(n:number)=>'$'+(n/100).toFixed(2)

export default function OrderSummary({order,merchant=false}:{order:Receipt,merchant?:boolean}){
  const subtotal=order.items.reduce((sum,i)=>sum+i.quantity*i.priceMinor,0)
  return <div className="receipt">
    <div className="receipt-meta">{merchant?'下单时间':'Placed'} {new Date(order.createdAt).toLocaleString(merchant?'zh-CN':'en-US')}
      {order.tracking&&<span>{merchant?'物流单号':'Tracking number'} · {order.tracking}</span>}</div>
    {order.items.map(item=><div className="receipt-item" key={item.sku}>
      <div><strong>{item.title}</strong>
        <small>{item.label.replace(/ · (Supplier stock|CJ warehouse)$/,'')}{merchant?' · SKU '+item.sku:''}</small>
        <small>{item.quantity} × {money(item.priceMinor)}</small></div>
      <strong>{money(item.quantity*item.priceMinor)}</strong>
    </div>)}
    <dl>
      <dt>{merchant?'商品小计':'Subtotal'}</dt><dd>{money(subtotal)}</dd>
      <dt>{merchant?'美国境内运费':'US shipping'}</dt><dd>{money(order.shippingMinor)}</dd>
      <dt>{merchant?'订单合计':'Total'} (USD)</dt><dd>{money(order.totalMinor)}</dd>
    </dl>
  </div>
}

import {useEffect,useState} from 'react'

type Report={
  live:number,waiting:number,pending:number,warningLevel:number,
  orders:{status:string,quantity:number,testMinor:number}[],
  alerts:{id:number,title:string,sku:string,available:number,syncError?:string}[],
  tasks:{state:string,title:string,happened:string}[],
  events:{action:string,subject:string,happened:string}[]
}
const labels:Record<string,string>={DRAFT:'创建草稿',approve:'审核商品',publish:'发布商品',reapprove:'重新审核',withdraw:'下架商品',
  STOCK:'调整库存',CJ_SYNC:'同步库存',DISPLAY:'修改分类与推荐',GALLERY:'保存商品图集',PHOTO:'更新附图',WARNING:'修改库存预警值',
  APPROVED:'已通过',REJECTED:'已退回',FAILED:'生成失败',PENDING:'待审核',RUNNING:'生成中',
  PAID:'模拟付款',LATE_PAYMENT:'支付超时',CREATED:'创建订单',SHIPPED:'模拟发货',COMPLETED:'确认收货',EXPIRED:'订单超时',CANCELLED:'取消订单'}
const eventText=(action:string,subject:string)=>{
  const [id,key,featured]=subject.split(' ')
  const names:Record<string,string>={desk:'桌面收纳',pens:'笔筒与笔袋',cable:'理线与数码收纳',stands:'设备支架',lighting:'桌面照明',other:'其他'}
  if(action==='DISPLAY')return '商品 #'+id+' · '+names[key]+(featured?' · 首页推荐':'')
  if(action==='PHOTO')return '商品 #'+id.replace('/',' · 附图 ')
  if(action==='WARNING')return '预警线 '+id+' 件'
  return (['PENDING','PAID','SHIPPED','COMPLETED','EXPIRED','CANCELLED','LATE_PAYMENT'].includes(action)?'订单 #':'商品 #')+id
}
const date=(s:string)=>new Date(s).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})
type Props={view:string,expired:()=>void,go:(target:string,filter?:string)=>void,show:(id:number)=>void}
export default function Operations({view,expired,go,show}:Props){
  const [report,set]=useState<Report>()
  const [busy,wait]=useState(false)
  const [message,tell]=useState('')
  async function load(limit?:number){
    wait(true);tell('')
    const url='/api/admin/operations'
    try{
      if(limit!==undefined){
        const saved=await fetch(url,{method:'PUT',headers:{'Content-Type':'application/json','X-Shop-Request':'1'},body:JSON.stringify({warningLevel:limit})})
        if(saved.status===401)return expired()
        if(!saved.ok)throw Error()
      }
      const r=await fetch(url)
      if(r.status===401)return expired()
      if(!r.ok)throw Error()
      set(await r.json())
      if(limit!==undefined)tell('库存预警值已保存')
    }catch{tell('读取失败，请刷新核对')}
    finally{wait(false)}
  }
  useEffect(()=>{void load()},[view])
  const count=(key:string)=>report?.orders.find(o=>o.status===key)?.quantity||0
  const total=report?.orders.reduce((n,o)=>n+o.quantity,0)||0
  const test=report?.orders.reduce((n,o)=>n+o.testMinor,0)||0
  return <fieldset disabled={busy} className="ops">
    <p role="status">{busy?'正在读取…':message}</p>
    {report&&(view==='settings'?<>
      <section><h2>店铺信息</h2><p>美国市场　·　英文店铺　·　美元结算</p><small>当前仅支持模拟订单，不产生真实扣款或发货。</small></section>
      <section><h2>库存预警</h2>
        <form onSubmit={e=>{e.preventDefault();void load(Number(new FormData(e.currentTarget).get('limit')))}} key={report.warningLevel}>
          <label>可售库存低于或等于多少件时提醒？<input required type="number" name="limit" defaultValue={report.warningLevel} min="0" max="999"/></label>
          <button>保存预警值</button>
        </form>
      </section>
    </>:view==='log'?<section><header><h2>最近 40 条操作</h2><button className="plain" onClick={()=>load()}>刷新记录</button></header>
      {report.events.map((e,i)=><div className="event" key={i}><b>{e.action==='PENDING'?'创建订单':labels[e.action]||e.action}</b><span title={eventText(e.action,e.subject)}>{eventText(e.action,e.subject)}</span><time>{date(e.happened)}</time></div>)}
      {!report.events.length&&<p>暂无记录</p>}
    </section>:<>
      <section className="stats"><header><h2>店铺概况</h2><button className="plain" onClick={()=>load()}>刷新数据</button></header>
        <div className="numbers">
          <div>正式销售额<strong>$0.00</strong><small>尚未开通真实支付</small></div>
          <div>模拟支付金额<strong>${(test/100).toFixed(2)}</strong><small>仅统计成功的测试支付</small></div>
          <div>测试订单<strong>{total}</strong><small>已完成 {count('COMPLETED')} 单</small></div>
          <div>在售商品<strong>{report.live}</strong><small>含演示商品</small></div>
        </div>
      </section>
      <div className="split"><section><h2>待办事项</h2>
        <button className="row" onClick={()=>go('orders','PAID')}>待发货订单 <b>{count('PAID')}　›</b></button>
        <button className="row" onClick={()=>go('copy','PENDING')}>待审核文案 <b>{report.pending}　›</b></button>
        <button className="row" onClick={()=>go('inbox','WAITING')}>待人工接管 <b>{report.waiting}　›</b></button>
      </section>
      <section><header><h2>选品与文案动态</h2><button className="plain" onClick={()=>go('copy')}>查看任务</button></header>
        {report.tasks.map((t,i)=><div className="event" key={i}><span>{t.title}</span><small>{labels[t.state]}</small><time>{date(t.happened)}</time></div>)}
        {!report.tasks.length&&<p>暂无任务</p>}
      </section></div>
      <section><header><h2>库存提醒 · {report.alerts.length} 个规格</h2><button className="plain" onClick={()=>go('settings')}>设置预警值</button></header>
        <small>可售不超过 {report.warningLevel} 件或同步异常。点击商品查看明细。</small>
        {!report.alerts.length&&<p>暂时没有库存预警</p>}
        {report.alerts.map(a=><button key={a.sku} className="row" onClick={()=>show(a.id)}><span>{a.title}<small>商品 #{a.id} · 查看库存明细</small></span><b>{a.syncError?'同步异常':'可售 '+a.available+' 件'}　›</b></button>)}
      </section>
    </>)}
  </fieldset>
}

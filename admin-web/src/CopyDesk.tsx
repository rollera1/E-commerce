import {useEffect,useState} from 'react'

type Copy = {title:string,description:string,bulletPoints:string[],seoTitle:string,metaDescription:string,tags:string[]}
type Job = {baseVersion:number,id:string,pid:string,parent?:string,state:string,live:boolean,reason?:string,
  report?:{error?:string,durationMs:number,result?:{mode:string,tokens:number,content:Copy}}}
type Candidate = {id:string,name:string,usd:string,warehouse:number,matches:string[]}
const errors:Record<string,string> = {
  TRANSPORT_OR_FORMAT:'连接或响应格式异常，调用结果未知。请先核对用量。',
  TIMEOUT:'请求超时，请先核对用量。',
  CONNECT_ERROR:'无法连接服务，请检查网络与代理。',
  CONNECTION_LOST:'连接中断，请先核对用量。',
  TRUNCATED_RESPONSE:'响应不完整，请先核对用量。',
  INVALID_RESPONSE:'响应格式异常，请先核对用量。',
  REFINE_QUERY:'请改用英文商品词，或输入如“白色台灯，预算 20 美元”。',
  CJ_1600014:'CJ 账号暂停了 API 访问，请在 My CJ 重新启用。',
  CJ_1600201:'CJ 点数不足，请核对账户额度。',
  CJ_COOLDOWN:'CJ 请求暂停，请稍后重试。',
  OVER_BUDGET:'复核时所有现货规格均已超过预算，未调用模型。',
  CHECK_EXTERNAL:'外部请求结果未知，请核对用量，系统不会自动重复调用。',
  CANCELLED:'已取消，已发出的调用仍可能计费。',
  NO_VERIFIED_STOCK:'没有可核验的美国仓现货规格。'
}
type Props = {expired:()=>void,created:(id:number)=>void}
const states:Record<string,string> = {PENDING:'待审核',REJECTED:'已退回',APPROVED:'已通过',FAILED:'失败',RUNNING:'生成中'}

export default function CopyDesk({expired,created}:Props) {
  const [jobs,list]=useState<Job[]>([])
  const [job,select]=useState<Job>()
  const [items,results]=useState<Candidate[]>([])
  const [chosen,choose]=useState<Candidate>()
  const [budget,setBudget]=useState<string>()
  const [busy,pending]=useState(false)
  const [message,notify]=useState('')
  const data=job?.report?.result
  const copy=data?.content

  async function api(path='',body?:unknown) {
    const res=await fetch('/api/admin/copy'+path,{method:body?'POST':'GET',
      headers:{'Content-Type':'application/json','X-Shop-Request':'1'},body:JSON.stringify(body)})
    if(res.status===401) expired()
    if(!res.ok) throw Error(res.status===409?'状态已变更，请刷新核对版本。':'操作未完成，请检查输入和服务配置。')
    const response=await res.json()
    if(response.error) throw Error(errors[response.error]||response.error)
    return response
  }
  async function run(task:()=>Promise<void>) {
    pending(true)
    notify('')
    try {await task()}
    catch(error) {notify(error instanceof Error?error.message:'连接异常，请刷新任务列表。')}
    finally {pending(false)}
  }
  async function refresh(id?:string) {
    const rows:Job[]=await api()
    list(rows)
    const key=id||rows[0]?.id
    if(key) select(await api('/'+key))
  }
  useEffect(()=>{void run(()=>refresh())},[])
  useEffect(()=>{
    if(job?.state!=='RUNNING'||busy) return
    let active=true
    const timer=setTimeout(async()=>{
      try {
        const latest=await api('/'+job.id)
        if(active) {
          select(latest)
          list(rows=>rows.map(row=>row.id===latest.id?latest:row))
        }
      } catch {if(active) notify('任务状态读取失败，请刷新任务。')}
    },2500)
    return ()=>{active=false;clearTimeout(timer)}
  },[job,busy])
  function start(pid:string,live:boolean,parent?:string,maxUsd?:string) {
    void run(async()=>{
      const result=await api('',{id:crypto.randomUUID(),pid,live,parent,maxUsd})
      await refresh(result.id)
    })
  }
  return <fieldset className="desk" disabled={busy}>
    <aside><button onClick={()=>run(()=>refresh(job?.id))}>刷新任务</button>
      {jobs.map(j=><button className="row" key={j.id} aria-pressed={j.id===job?.id}
        onClick={()=>run(async()=>select(await api('/'+j.id)))}>
        {j.pid}<small>{states[j.state]} · {j.live?'真实模型':'离线样例'} · {j.id.slice(0,8)}</small></button>)}
    </aside>
    <section>
      <h2>选品与英文文案</h2>
      <form onSubmit={e=>{
        e.preventDefault()
        const form=new FormData(e.currentTarget)
        results([])
        choose(undefined)
        void run(async()=>{
          const response=await api('/search',{id:crypto.randomUUID(),keyword:form.get('keyword'),maxUsd:Number(form.get('maxUsd'))})
          results(response.result.items)
          const {keywords,maxUsd,rejected,items}=response.result
          setBudget(maxUsd)
          notify(`检索 ${keywords.join(' → ')}，上限 $${maxUsd}。已过滤 ${rejected.length} 项，可选 ${items.length} 项。`)
        })
      }}>
        <label>选品需求<input name="keyword" placeholder="白色台灯，预算 20 美元或英文商品词" required maxLength={80}/></label>
        <label>最高货源价（美元）<input name="maxUsd" required type="number" min="1" max="100000" defaultValue={25}/></label>
        <button>查询 CJ（消耗点数，最多两次）</button>
      </form>
      {items.length>0&&<p>优先匹配原词，再按低价、库存排序。确认后复核美国仓规格。</p>}
      {items.map(item=><button className="row" key={item.id} aria-pressed={chosen?.id===item.id} onClick={()=>choose(item)}>
        {item.name} · USD {item.usd} · 列表库存 {item.warehouse}<small>匹配 {item.matches.join(' · ')}</small></button>)}
      {chosen&&<div><p>已选 {chosen.name}</p>
        <button onClick={()=>{start(chosen.id,true,undefined,budget);choose(undefined)}}>确认选品并调用模型</button>
        <button className="plain" onClick={()=>choose(undefined)}>取消选品</button></div>}
      <button className="plain" onClick={()=>start('sample-lamp',false)}>离线台灯样例</button>
      <button className="plain" onClick={()=>start('sample-lamp',true)}>用真实模型生成台灯文案</button>
      <p role="status">{busy?'正在处理…':message}</p>
      {job&&<div key={job.id}><h3>{states[job.state]} · {job.pid}</h3>
        <small>{job.id}　{job.live?'真实模型':'离线样例'}　{data?.tokens??'—'} tokens</small>
        {job.parent&&<button className="plain" onClick={()=>run(()=>refresh(job.parent))}>查看父版本</button>}
        {job.report?.error&&<p>{errors[job.report.error]||job.report.error}</p>}
        {job.state==='RUNNING'&&<button onClick={()=>run(async()=>{
          await api('/'+job.id+'/cancel',{})
          await refresh(job.id)
        })}>取消任务</button>}
        {copy&&<><h3>{copy.title}</h3><ul>{copy.bulletPoints.map((v,i)=><li key={i}>{v}</li>)}</ul>
          <p>{copy.description}</p><b>{copy.seoTitle}</b><p>{copy.metaDescription}</p><small>{copy.tags.join(' · ')}</small></>}
        {job.state==='PENDING'&&<form onSubmit={e=>{
          e.preventDefault()
          const reason=new FormData(e.currentTarget).get('reason')
          void run(async()=>{await api('/'+job.id+'/review',{approve:false,reason});await refresh(job.id)})
        }}>
          <button type="button" onClick={()=>run(async()=>{
            await api('/'+job.id+'/review',{approve:true});await refresh(job.id)
          })}>通过文案审核</button>
          <label>退回意见<textarea name="reason" required maxLength={500}/></label>
          <button className="plain">退回</button>
        </form>}
        {job.state==='REJECTED'&&<><p>{job.reason}</p>
          <button onClick={()=>start(job.pid,job.live,job.id)}>{job.live?'调用模型返修':'离线返修'}</button></>}
        {job.state==='APPROVED'&&<form onSubmit={e=>{
          e.preventDefault()
          const form=new FormData(e.currentTarget)
          void run(async()=>{
            const file=form.get('image') as File
            if(file.size>512000) throw Error('图片超过 500 KB')
            const image=await new Promise<string>((ok,fail)=>{
              const reader=new FileReader()
              reader.onload=()=>ok(String(reader.result).split(',')[1])
              reader.onerror=()=>fail(Error('图片读取失败'))
              reader.readAsDataURL(file)
            })
            const result=await api('/'+job.id+'/draft',{image,baseVersion:Number(form.get('baseVersion')),
              variants:[{sku:form.get('sku'),label:form.get('label'),stock:Number(form.get('stock')),price:form.get('price')}]})
            created(result.id)
          })
        }}>
          <label>主图 PNG<input required type="file" name="image" accept="image/png"/></label>
          <label>原商品版本（首次填 0）<input required type="number" name="baseVersion" min="0" defaultValue={job.baseVersion}/></label>
          <label>SKU<input name="sku" required/></label><label>规格<input name="label" required/></label>
          <label>售价 USD<input name="price" type="number" min=".01" step=".01" required/></label>
          <label>在库<input name="stock" type="number" min="0" required/></label>
          <button>创建待审草稿</button>
        </form>}
      </div>}
    </section>
  </fieldset>
}

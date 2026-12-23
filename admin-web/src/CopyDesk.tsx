import {useEffect,useState} from 'react'

type Copy = {title:string,description:string,bulletPoints:string[],seoTitle:string,metaDescription:string,tags:string[]}
type Supply = {vid:string,name:string,warehouse:number,usd:string}
type Job = {linked?:{productId:number,version:number,state:string},title?:string,createdAt?:string,baseVersion:number,id:string,pid:string,parent?:string,selectionId?:string,state:string,live:boolean,reason?:string,
  report?:{error?:string,durationMs:number,result?:{mode:string,tokens:number,content:Copy,snapshot?:{captured:string,variants?:Supply[]}}}}
type Candidate = {id:string,name:string,usd:string,highUsd?:string,warehouse:number,matches:string[]}
const errors:Record<string,string> = {
  NO_IMAGE:'无法获取 CJ 图片，请上传 PNG 主图。',
  REVISION_UNCHANGED:'返修内容未改变，请查看父版本并检查退回意见。',
  REVISION_LENGTH:'返修标题长度未满足退回要求，请查看父版本。',
  SELECTION_MISMATCH:'商品或预算与选品记录不符，未调用模型。',
  TRANSPORT_OR_FORMAT:'连接或响应格式异常，调用结果未知。请先核对用量。',
  TIMEOUT:'请求超时，请先核对用量。',
  CONNECT_ERROR:'无法连接服务，请检查网络与代理。',
  CONNECTION_LOST:'连接中断，请先核对用量。',
  TRUNCATED_RESPONSE:'响应不完整，请先核对用量。',
  INVALID_RESPONSE:'响应格式异常，请先核对用量。',
  REFINE_QUERY:'请改用英文商品词，或输入如“桌面收纳盒，预算 15 美元”。只填写一个美元上限。',
  CJ_1600014:'CJ 账号暂停了 API 访问，请在 My CJ 重新启用。',
  CJ_1600201:'CJ 点数不足，请核对账户额度。',
  CJ_COOLDOWN:'CJ 请求暂停，请稍后重试。',
  OVER_BUDGET:'复核时所有现货规格均已超过预算，未调用模型。',
  CHECK_EXTERNAL:'外部请求结果未知，请核对用量，系统不会自动重复调用。',
  CANCELLED:'已取消，已发出的调用仍可能计费。',
  NO_VERIFIED_STOCK:'没有可核验的美国仓现货规格。'
}
type Search = {id:string,keyword:string,maxUsd:number}
type HistoryItem = Search & {state:string,attempt:number,calls:number,error?:string}
const pendingKey='shop.pendingSelection'
function pendingSearch():Search|undefined {
  try {
    const v=JSON.parse(sessionStorage.getItem(pendingKey)||'null')
    if(v&&/^[a-f0-9-]{36}$/.test(v.id)&&typeof v.keyword==='string'&&v.keyword.length<=80&&
      Number.isInteger(v.maxUsd)&&v.maxUsd>0&&v.maxUsd<=100000) return v
  } catch {return undefined}
}
type Props = {pendingOnly:boolean,expired:()=>void,created:(id:number)=>void}
const labels:Record<string,string>={cj_list_http:'CJ 列表请求',model_http:'模型请求',requested:'发起请求',claim:'领取任务',finish:'结束',verify:'核验库存',generate:'生成文案',selection:'选品',running:'运行中',started:'已开始',saved:'已保存',succeeded:'成功',failed:'失败',cancelled:'已取消',cancel:'取消'}
const translate=(s:string)=>labels[s]||s
const states:Record<string,string> = {PENDING:'待审核',REJECTED:'已退回',APPROVED:'已通过',FAILED:'失败',RUNNING:'生成中'}

export default function CopyDesk({expired,created,pendingOnly}:Props) {
  const [group,filter]=useState(pendingOnly?'pending':'real')
  const [jobs,list]=useState<Job[]>([])
  const [job,select]=useState<Job>()
  const [items,results]=useState<Candidate[]>([])
  const [chosen,choose]=useState<Candidate>()
  const [budget,setBudget]=useState<string>()
  const [selectionId,setSelectionId]=useState<string>()
  const [trace,setTrace]=useState<{id:string,state:string,attempt:number,steps:{tool:string,outcome:string,ms:number}[]}>()
  const [searching,searchingNow]=useState(false)
  const [unfinished,remember]=useState(pendingSearch)
  const [history,showHistory]=useState<HistoryItem[]>()
  const [keyword,setKeyword]=useState(unfinished?.keyword??'')
  const [limit,setLimit]=useState(String(unfinished?.maxUsd??25))
  const [previous,compare]=useState<Job>()
  const [busy,pending]=useState(false)
  const [message,notify]=useState('')
  const data=job?.report?.result
  const copy=data?.content
  const [choice,setChoice]=useState<{job:string,vid:string}>()
  const [photo,setPhoto]=useState<{job:string,vid:string,png:string,specific:boolean}>()
  const variants=data?.snapshot?.variants??[]
  const variant=variants.find(v=>choice?.job===job?.id&&choice?.vid===v.vid)??variants[0]

  const imported=photo&&photo.job===job?.id&&photo.vid===variant?.vid?photo:undefined
  async function importPhoto(id:string,vid:string) {
    const {result}=await api('/'+id+'/photo/'+encodeURIComponent(vid),{})
    const blob=new Blob([Uint8Array.from(atob(result.image),c=>c.charCodeAt(0))])
    const bitmap=await createImageBitmap(blob)
    try {
      const canvas=document.createElement('canvas')
      for(let size=1200;size>=240;size-=120){
        const scale=Math.min(1,size/Math.max(bitmap.width,bitmap.height))
        canvas.width=Math.max(1,Math.round(bitmap.width*scale))
        canvas.height=Math.max(1,Math.round(bitmap.height*scale))
        canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height)
        const png=canvas.toDataURL().split(',')[1]
        if(png.length<=682664){setPhoto({job:id,vid,png,specific:result.specific});return}
      }
      throw Error('图片过大，请上传 PNG 主图。')
    } finally {bitmap.close()}
  }

  async function api(path='',body?:unknown) {
    const res=await fetch('/api/admin/copy'+path,{method:body?'POST':'GET',
      headers:{'Content-Type':'application/json','X-Shop-Request':'1'},body:JSON.stringify(body)})
    if(res.status===401) expired()
    if(!res.ok) throw Error(res.status===409?'状态已变更，请刷新核对版本。':'操作未完成，请检查输入和服务配置。')
    const response=await res.json()
    if(path==='/search') return response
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
    const key=id||rows.find(row=>pendingOnly?row.state==='PENDING':row.pid!=='sample-lamp')?.id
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
      const result=await api('',{id:crypto.randomUUID(),pid,live,parent,maxUsd,selectionId:maxUsd?selectionId:undefined})
      await refresh(result.id)
    })
  }
  function changeCriteria() {
    if(!selectionId)return
    results([])
    choose(undefined)
    setSelectionId(undefined)
    setBudget(undefined)
    notify('条件已更改，请重新查询。')
  }
  function search(request:Search) {
    void run(async()=>{
      showHistory(undefined)
      setKeyword(request.keyword)
      setLimit(String(request.maxUsd))
      results([])
      choose(undefined)
      setSelectionId(undefined)
      sessionStorage.setItem(pendingKey,JSON.stringify(request))
      remember(request)
      searchingNow(true)
      try {
        const response=await api('/search',request)
        if(['IN_PROGRESS','UNAVAILABLE','WORKER_FAILED','WORKER_TIMEOUT','INTERRUPTED'].includes(response.error)) {
          notify('任务尚未返回结果，请稍后继续原任务。')
          return
        }
        sessionStorage.removeItem(pendingKey)
        remember(undefined)
        if(response.error) {
          notify(errors[response.error]||'查询未完成，请核对服务配置与用量。')
          return
        }
        const {keywords,maxUsd,rejected,items}=response.result
        setSelectionId(request.id)
        results(items)
        setBudget(maxUsd)
        const hint=items.length?'':rejected.includes('PRICE')?' 没有合适的商品，请检查价格上限或调整关键词。':' 没有合适的商品，请调整关键词。'
        notify(`检索 ${keywords.join(' → ')}，上限 $${maxUsd}。已过滤 ${rejected.length} 项，可选 ${items.length} 项。${hint}`)
      } catch {
        notify('服务不可用或连接中断。恢复后请继续原任务，避免重复查询。')
      } finally {searchingNow(false)}
    })
  }
  return <fieldset className="desk" disabled={busy}>
    <aside><div className="tools"><b>任务记录</b><button className="plain" onClick={()=>run(()=>refresh(job?.id))}>刷新任务</button></div>
      <div className="tabs">{[['real','货源商品'],['pending','待审核'],['sample','样例'],['all','全部']].map(([value,label])=>
        <button key={value} aria-pressed={group===value} onClick={()=>filter(value)}>{label}</button>)}</div>
      {group==='pending'&&!busy&&!jobs.some(j=>j.state==='PENDING')&&<p>暂无待审核文案</p>}
      {jobs.filter(j=>group==='pending'?j.state==='PENDING':group==='all'||(j.pid==='sample-lamp')===(group==='sample')).map(j=><button className="row" data-task={j.id} key={j.id} aria-pressed={j.id===job?.id}
        onClick={()=>run(async()=>select(await api('/'+j.id)))}>
        <b>{j.pid==='sample-lamp'?'台灯文案样例':j.title||'货源商品文案'}</b>
        <small><span className={'badge '+j.state}>{states[j.state]}</span> {j.parent?'返修':'首稿'} · {j.createdAt?.replace('T',' ').slice(5,16)}</small></button>)}
    </aside>
    <section>
      <h2>选品与英文文案</h2>
      <form className="criteria" onSubmit={e=>{
        e.preventDefault()
        const form=new FormData(e.currentTarget)
        search({id:crypto.randomUUID(),keyword:String(form.get('keyword')).trim(),maxUsd:Number(form.get('maxUsd'))})
      }}>
        <label>选品需求<input name="keyword" value={keyword} onChange={e=>{changeCriteria();setKeyword(e.target.value)}} placeholder="例如：桌面收纳盒，预算 15 美元" required maxLength={80}/></label>
        <label>最高货源价（美元）<input name="maxUsd" required type="number" min="1" max="100000" value={limit} onChange={e=>{changeCriteria();setLimit(e.target.value)}}/></label>
        <button disabled={!!unfinished}>查询 CJ（消耗点数，最多两次）</button>
      </form>
      <small className="queryHint">可组合条件，例如“美国仓理线夹，库存至少 20 件，预算 10 美元”。</small>
      <button className="plain" aria-expanded={!!history} onClick={()=>history?showHistory(undefined):
        run(async()=>showHistory((await api('/selections')).result.items))}>{history?'收起历史':'选品历史'}</button>
      {history&&<div className="selectionHistory">
        <p>{history.length?'最多显示 20 条，运行中的任务优先。历史结果不代表当前库存。':'暂无选品记录'}</p>
        {history.map(h=><div key={h.id} data-selection={h.id}>
          <b>{h.keyword}</b> <span className="badge">{translate(h.state)}</span>
          <small>任务 {h.id} · 领取 {h.attempt} 次 · {h.calls?'CJ 列表请求 '+h.calls+' 次':'无请求记录'}</small>
          {h.error&&<p>{errors[h.error]||'任务未完成，请核对服务状态。'}</p>}
          {['running','succeeded'].includes(h.state)&&<button className="plain" disabled={!!unfinished}
            onClick={()=>search({id:h.id,keyword:h.keyword,maxUsd:h.maxUsd})}>
            {h.state==='running'?'继续此任务':'查看已保存结果'}</button>}
        </div>)}
      </div>}
      {searching&&<p role="status">正在查询 CJ 美国仓，筛选符合预算的商品…</p>}
      {unfinished&&!searching&&<div>
        <p>上次查询未完成 · {unfinished.keyword} · 上限 ${unfinished.maxUsd}</p>
        <small>任务编号 {unfinished.id}。继续将沿用原条件，重新查询可能再次消耗点数。</small>
        <button onClick={()=>search(unfinished)}>继续原任务</button>
        <button className="plain" onClick={()=>{sessionStorage.removeItem(pendingKey);remember(undefined);notify('已移除本页记录，后台任务不会被取消。')}}>放弃恢复</button>
      </div>}
      {!busy&&message&&<p role="status">{message}</p>}
      {items.length>0&&<p>优先匹配原词，再按低价、库存排序。确认后复核美国仓规格。</p>}
      {items.map(item=><button className="row" key={item.id} aria-pressed={chosen?.id===item.id} onClick={()=>choose(item)}>
        {item.name} · USD {item.usd}{item.highUsd&&' – '+item.highUsd} · 列表库存 {item.warehouse}<small>匹配 {item.matches.join(' · ')}</small></button>)}
      {chosen&&<div><p>已选 {chosen.name}</p>
        <button onClick={()=>{start(chosen.id,true,undefined,budget);choose(undefined)}}>确认选品并调用模型</button>
        <button className="plain" onClick={()=>choose(undefined)}>取消选品</button></div>}
      <button className="plain" onClick={()=>start('sample-lamp',false)}>离线台灯样例</button>
      <button className="plain" onClick={()=>start('sample-lamp',true)}>用真实模型生成台灯文案</button>
      {busy&&!searching&&<p role="status">正在处理…</p>}
      {job&&<div key={job.id}><h3><span className={'badge '+job.state}>{states[job.state]}</span> {copy?.title||'文案任务'}</h3>
        <details><summary>任务详情与执行记录</summary>
        <small>货源编号 {job.pid}</small>
        <small>{job.id}　{job.live?'真实模型':'离线样例'}　{data?.tokens??'—'} 个词元</small>
        <p>文案耗时 {job.report?.durationMs??'—'} 毫秒 · 仅生成，须人工审核</p>
        {[job.id,job.selectionId].map(id=>id&&<div key={id} style={{overflowWrap:'anywhere'}}>
          <button className="plain" onClick={()=>run(async()=>{
            const report=await api('/'+id+'/trace')
            setTrace({id,...report.result})
          })}>{id===job.id?'查看文案步骤':'查看选品步骤'}</button>
          {id!==job.id&&<small>只读检索 · {id}</small>}
          {trace?.id===id&&<div><p>{translate(trace.state)} · 领取 {trace.attempt} 次</p>
            {trace.steps.map((s,i)=><small key={i}>{translate(s.tool)} · {translate(s.outcome)} · {s.ms} 毫秒</small>)}</div>}
        </div>)}
        </details>
        {job.parent&&<button className="plain" onClick={()=>run(()=>refresh(job.parent))}>查看父版本</button>}
        {job.parent&&copy&&<>
          <button className="plain" onClick={()=>run(async()=>compare(previous?.id===job.parent?undefined:await api('/'+job.parent)))}>
            {previous?.id===job.parent?'收起对比':'对比返修前后'}</button>
          {previous?.id===job.parent&&previous?.report?.result&&<div className="revision">
            <p>退回意见 · {previous.reason}</p>
            <h3>返修前</h3><b>{previous.report.result.content.title}</b>
            <p>{previous.report.result.content.description}</p>
            <ul>{previous.report.result.content.bulletPoints.map((v,i)=><li key={i}>{v}</li>)}</ul>
            <p>SEO 标题 · {previous.report.result.content.seoTitle}</p>
            <p>搜索摘要 · {previous.report.result.content.metaDescription}</p>
            <small>{previous.report.result.content.tags.join(' · ')}</small>
            <h3>返修后</h3>
          </div>}
        </>}
        {job.report?.error&&<p>{errors[job.report.error]||job.report.error}</p>}
        {job.state==='RUNNING'&&<button onClick={()=>run(async()=>{
          await api('/'+job.id+'/cancel',{})
          await refresh(job.id)
        })}>取消任务</button>}
        {copy&&<><h3>{copy.title}</h3><ul>{copy.bulletPoints.map((v,i)=><li key={i}>{v}</li>)}</ul>
          <p>{copy.description}</p><b>{copy.seoTitle}</b><p>{copy.metaDescription}</p><small>{copy.tags.join(' · ')}</small></>}
        {job.state==='PENDING'&&<form onSubmit={e=>{
          e.preventDefault()
          const reason=String(new FormData(e.currentTarget).get('reason')).trim()
          if(!reason) {notify('请填写具体的退回意见。');return}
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
        {job.linked&&<div><p>已创建商品 #{job.linked.productId} · 版本 {job.linked.version}</p>
          <button onClick={()=>created(job.linked!.productId)}>打开商品当前版本</button></div>}
        {job.state==='APPROVED'&&!job.linked&&<form onSubmit={e=>{
          e.preventDefault()
          const form=new FormData(e.currentTarget)
          void run(async()=>{
            const file=form.get('image') as File
            if(!imported&&file.size>512000) throw Error('图片超过 500 KB')
            const image=imported?.png??await new Promise<string>((ok,fail)=>{
              const reader=new FileReader()
              reader.onload=()=>ok(String(reader.result).split(',')[1])
              reader.onerror=()=>fail(Error('图片读取失败'))
              reader.readAsDataURL(file)
            })
            const result=await api('/'+job.id+'/draft',{image,variantId:variant?.vid,baseVersion:Number(form.get('baseVersion')),
              variants:[{sku:form.get('sku'),label:form.get('label'),stock:Number(form.get('stock')),price:form.get('price')}]})
            created(result.id)
          })
        }}>
          {variant&&<label>选择美国仓规格
            <select name="variantId" style={{width:'100%'}} value={variant.vid}
              onChange={e=>setChoice({job:job.id,vid:e.target.value})}>
              {variants.map(v=><option key={v.vid} value={v.vid}>{v.name} · USD {v.usd} · 库存 {v.warehouse}</option>)}
            </select>
            <small>选品核验时间 {data?.snapshot?.captured}，库存上限按当时数据计算。</small>
          </label>}
          {variant&&!imported&&<button type="button" className="plain" onClick={()=>run(()=>importPhoto(job.id,variant.vid))}>导入 CJ 图片（消耗点数）</button>}
          {imported?<div><img width="160" alt="CJ 主图预览" src={'data:image/png;base64,'+imported.png}/>
            <small>{imported.specific?'规格图':'商品通用图，请核对是否与规格一致'}</small>
            <button type="button" className="plain" onClick={()=>setPhoto(undefined)}>改用本地图片</button>
            </div>:<label>主图 PNG<input key={variant?.vid} required type="file" name="image" accept="image/png"/></label>}
          <label>原商品版本<input readOnly required type="number" name="baseVersion" min="0" defaultValue={job.baseVersion}/></label>
          <label>SKU<small>最多 64 位，仅限大写字母、数字、短横线和下划线</small>
            {variant&&<small>测试店保留默认编号可自动同步美国仓库存，最多 10 件。自定义编号改为手动管理。</small>}
            <input key={variant?.vid} defaultValue={variant&&/^[A-Z0-9_-]{1,61}$/.test(variant.vid)?'CJ-'+variant.vid:''} name="sku" required maxLength={64} pattern="[A-Z0-9_\-]+"
              onChange={e=>{e.currentTarget.value=e.currentTarget.value.toUpperCase()}}/></label><label>规格<input key={variant?.vid} name="label" required readOnly={!!variant} defaultValue={variant?.name}/></label>
          <label>售价 USD<input name="price" type="number" min=".01" step=".01" required/></label>
          <label>在库<input key={variant?.vid} name="stock" type="number" min={variant?1:0} max={variant?.warehouse} required/></label>
          <button>创建待审草稿</button>
        </form>}
      </div>}
    </section>
  </fieldset>
}

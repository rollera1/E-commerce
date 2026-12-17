import CopyDesk from './CopyDesk'
import Inbox from './Inbox'
import Orders from './Orders'
import {useEffect, useState} from 'react'

const states = {DRAFT:'待审核', APPROVED:'待发布', LIVE:'在售', RETIRED:'已下架'}
type Item = {id:number, title:string, version:number, state:keyof typeof states, published:number|null}
type Variant = {sku:string,label:string,priceMinor:number,available:number,onHand:number,stockVersion:number}
type Detail = Item & {description:string,image:string,variants:Variant[],currency:string}
type Props = {exit:()=>void,expired:()=>void,error:string}
type Knowledge = {status:'OFFLINE'|'READY'|'PENDING',note:string,revision:number,version?:number,title?:string}

export default function Catalog({exit,expired,error}:Props) {
  const [copy,showCopy] = useState(false)
  const [inbox,showInbox] = useState(false)
  const [orders,toggle] = useState(false)
  const [rows,setRows] = useState<Item[]>([])
  const [page,setPage] = useState(0)
  const [currency,setCurrency] = useState('')
  const [detail,setDetail] = useState<Detail>()
  const [knowledge,setKnowledge]=useState<Knowledge>()
  useEffect(()=>setKnowledge(undefined),[detail?.id,detail?.version,detail?.state])
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState('')
  const [draftId,setDraftId] = useState(() => crypto.randomUUID())
  const [count,setCount] = useState(1)

  async function request(path:string, body?:unknown, method=body?'POST':'GET') {
    const response = await fetch('/api/admin/products'+path, {
      method, headers:{'Content-Type':'application/json','X-Shop-Request':'1'},
      body: JSON.stringify(body)
    })
    if (response.status === 401) expired()
    if (!response.ok) throw Error(response.status===409 ? '版本、库存或 SKU 冲突，请刷新核对' :
      response.status===400 ? '请检查图片、价格和规格，SKU 不能重复' : '操作失败，请刷新确认当前状态')
    return response.headers.get('content-type')?.includes('json') ? response.json() : undefined
  }

  async function run(work:()=>Promise<void>) {
    setBusy(true)
    setMessage('')
    try { await work() }
    catch(e) { setMessage(e instanceof Error ? e.message : '服务连接中断') }
    finally { setBusy(false) }
  }

  async function load(next:number, id?:number) {
    const result = await request('?page='+next)
    setRows(result.items)
    setCurrency(result.currency)
    setPage(next)
    const selected = id ?? result.items[0]?.id
    setDetail(selected ? await request('/'+selected) : undefined)
  }

  useEffect(()=>{void run(()=>load(0))},[])

  async function create(form:HTMLFormElement) {
    const data = new FormData(form)
    const file = data.get('image') as File
    if (file.size > 512000) throw Error('图片不能超过 500 KB')
    const image = await new Promise<string>((resolve,reject)=>{
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1])
      reader.onerror = () => reject(Error('无法读取图片'))
      reader.readAsDataURL(file)
    })
    const variants = Array.from({length:count},(_,i)=>({
      sku: data.get('sku'+i), label:data.get('label'+i),
      stock:Number(data.get('stock'+i)), price:data.get('price'+i)
    }))
    const result = await request('',{sourceKey:draftId,generationKey:'manual',baseVersion:0,
      title:data.get('title'),description:data.get('description'),image,currency,variants})
    await load(0,result.id)
  }

  function change(action:string, version:number) {
    if (!detail) return
    void run(async()=>{
      await request('/'+detail.id+'/'+action,{version})
      await load(page,detail.id)
    })
  }

  const live = rows.find(r=>r.id===detail?.id)?.published
  if(inbox) return <Inbox close={()=>showInbox(false)} expired={expired}/>
  return <main>
    <header><h1>{copy?'选品与文案':orders?'订单管理':'商品管理'}</h1><button className="plain" onClick={()=>{toggle(false);showCopy(!copy)}}>{copy?'返回商品':'选品与文案'}</button><button className="plain" onClick={()=>{showCopy(false);toggle(!orders)}}>{orders?'商品管理':'订单管理'}</button><button className="plain" onClick={exit}>退出登录</button></header>
    <button className="plain" onClick={()=>showInbox(true)}>客服会话</button>
    <p role="status">{message || error || (busy?'正在同步…':'')}</p>
    {copy ? <CopyDesk expired={expired} created={id=>{showCopy(false);void run(()=>load(0,id))}}/> : orders ? <Orders expired={expired}/> : <fieldset disabled={busy} className="desk">
      <aside>
        <button onClick={()=>{setDetail(undefined);setDraftId(crypto.randomUUID());setCount(1);setMessage('')}}>＋ 新建商品</button>
        {rows.map(row=><button className="row" aria-pressed={row.id===detail?.id} key={row.id}
          onClick={()=>run(async()=>setDetail(await request('/'+row.id)))}>
          <b>{row.title}</b><small>{states[row.state]}　版本 {row.version}</small>
        </button>)}
        <nav><button className="plain" disabled={!page} onClick={()=>run(()=>load(page-1))}>上一页</button>
          <button className="plain" onClick={()=>run(()=>load(page,detail?.id))}>刷新</button>
          <button className="plain" disabled={rows.length<20} onClick={()=>run(()=>load(page+1))}>下一页</button></nav>
      </aside>
      <section>
        {detail ? <>
          <div className="summary"><img src={'data:image/png;base64,'+detail.image} alt={detail.title}/>
            <div><strong>{states[detail.state]}　版本 {detail.version}</strong><h2>{detail.title}</h2>
              <p>{detail.description}</p></div></div>
          <h3>规格与库存</h3>
          {detail.variants.map(v=><form className="stock" key={detail.id+'-'+v.sku+'-'+v.stockVersion}
            onSubmit={event=>{
              event.preventDefault()
              const onHand = Number(new FormData(event.currentTarget).get('onHand'))
              void run(async()=>{
                await request('/'+detail.id+'/stock/'+v.sku,{stockVersion:v.stockVersion,onHand},'PUT')
                await load(page,detail.id)
              })
            }}>
            <div><b>{v.label}</b><small>{v.sku}</small></div>
            <div>{detail.currency} {(v.priceMinor/100).toFixed(2)}<small>可售 {v.available}</small></div>
            <label>在库<input required name="onHand" type="number" min="0" max="2147483647" defaultValue={v.onHand}/></label>
            <button className="plain">更新库存</button>
          </form>)}
          <footer>
            {detail.state==='DRAFT' && <button onClick={()=>change('approve',detail.version)}>审核通过</button>}
            {detail.state==='APPROVED' && <button onClick={()=>change('publish',detail.version)}>确认发布</button>}
            {live && <button className="plain" onClick={()=>change('withdraw',live)}>下架在售版本 {live}</button>}
          </footer>
          <h3>客服知识</h3>
          <button className="plain" onClick={()=>run(async()=>{
            setKnowledge(await request('/'+detail.id+'/knowledge/sync',{}))
          })}>同步并查看知识</button>
          {knowledge&&<form key={detail.id+'-'+knowledge.revision} onSubmit={event=>{
            event.preventDefault()
            const note=new FormData(event.currentTarget).get('note')
            void run(async()=>{
              setKnowledge(await request('/'+detail.id+'/knowledge',{note,revision:knowledge.revision},'PUT'))
              setMessage('人工说明已保存')
            })
          }}>
            <p>{knowledge.status==='READY'?'已同步版本 '+knowledge.version+' · '+knowledge.title:
              knowledge.status==='OFFLINE'?'商品未在售，客服不可引用':'待同步，客服暂不可引用'}</p>
            <label>英文客服说明<textarea name="note" maxLength={1500} defaultValue={knowledge.note}/></label>
            <button>保存人工说明</button>
          </form>}
        </> : <form key={draftId} onSubmit={event=>{
          event.preventDefault()
          const form = event.currentTarget
          void run(()=>create(form))
        }}>
          <h2>新建商品</h2>
          <label>商品名称<input name="title" required maxLength={180}/></label>
          <label>商品描述<textarea name="description" required rows={3} maxLength={5000}/></label>
          <label>商品主图 <small>PNG，最大 500 KB，宽高不超过 1600 像素</small>
            <input type="file" name="image" accept="image/png" required/></label>
          <h3>规格与库存</h3>
          {Array.from({length:count},(_,i)=><div className="stock" key={i}>
            <label>SKU<input name={'sku'+i} required pattern="[A-Z0-9_\-]{1,64}" title="大写字母、数字、下划线或短横线"/></label>
            <label>规格<input name={'label'+i} required maxLength={100}/></label>
            <label>售价 {currency}<input name={'price'+i} required type="number" step=".01" min=".01" max="9999999.99"/></label>
            <label>在库<input name={'stock'+i} required type="number" min="0" max="2147483647"/></label>
          </div>)}
          <button type="button" className="plain" disabled={count>=50} onClick={()=>setCount(count+1)}>＋ 增加规格</button>
          {count>1 && <button type="button" className="plain" onClick={()=>setCount(count-1)}>移除末行</button>}
          <footer>{currency ? <button>保存草稿</button> : '请先配置店铺币种'}</footer>
        </form>}
      </section>
    </fieldset>}
  </main>
}

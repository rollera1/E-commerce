import Gallery from './Gallery'
import Operations from './Operations'
import Icon from './Icon'
import CopyDesk from './CopyDesk'
import Inbox from './Inbox'
import Orders from './Orders'
import {useEffect, useState} from 'react'

const states = {DRAFT:'待审核', APPROVED:'待发布', LIVE:'在售', RETIRED:'已下架'}
type Item = {id:number, title:string, version:number, state:keyof typeof states, published:number|null}
type Summary = Item & {origin:string,priceMinor:number,available:number,variants:number}
type Variant = {origin?:string,supply?:string,warehouseQty?:number,factoryQty?:number,syncError?:string,syncedAt?:string,sku:string,label:string,priceMinor:number,available:number,onHand:number,stockVersion:number}
type Detail = Item & {category:string,featured:boolean,photos:number[],description:string,image:string,variants:Variant[],currency:string}
type Props = {exit:()=>void,expired:()=>void,error:string}
type Knowledge = {status:'OFFLINE'|'READY'|'PENDING',note:string,revision:number,version?:number,title?:string}

export default function Catalog({exit,expired,error}:Props) {
  const [copy,showCopy] = useState(false)
  const [editing,edit]=useState(false)
  const [query,search]=useState('')
  const [filter,apply]=useState({q:'',state:'CURRENT',sort:'new'})
  const [total,setTotal]=useState(0)
  const [checked,check]=useState<number[]>([])
  const [menu,expand]=useState(false)
  const [inbox,showInbox] = useState(false)
  const [orders,toggle] = useState(false)
  const [rows,setRows] = useState<Summary[]>([])
  const [page,setPage] = useState(0)
  const [currency,setCurrency] = useState('')
  const [detail,setDetail] = useState<Detail>()
  const [knowledge,setKnowledge]=useState<Knowledge>()
  useEffect(()=>setKnowledge(undefined),[detail?.id,detail?.version,detail?.state])
  const [busy,setBusy] = useState(true)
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

  async function load(next:number, id?:number, options=filter) {
    const result = await request('?page='+next+'&'+new URLSearchParams(options))
    apply(options)
    check([])
    setTotal(result.total??result.items.length)
    setRows(result.items)
    setCurrency(result.currency)
    setPage(next)
    setDetail(id ? await request('/'+id) : undefined)
    edit(false)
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

  const live = detail?.published??rows.find(r=>r.id===detail?.id)?.published
  const [extra,openExtra]=useState<'overview'|'settings'|'log'|null>(null)
  const [orderFilter,chooseStatus]=useState('')
  const current=extra??(inbox?'inbox':copy?'copy':orders?'orders':'product')
  const pages={overview:'经营概览',product:'商品管理',orders:'订单管理',copy:'选品与文案',inbox:'客服会话',settings:'店铺设置',log:'操作记录'} as const
  function navigate(key:string,filter='') {
    openExtra(key==='overview'||key==='settings'||key==='log'?key:null)
    chooseStatus(filter)
    window.scrollTo(0,0)
    expand(false);showCopy(key==='copy');toggle(key==='orders');showInbox(key==='inbox')
    if(key==='product') {setDetail(undefined);edit(false)}
    setMessage('')
  }
  function exportRows() {
    const csv=rows.filter(item=>!checked.length||checked.includes(item.id)).map(item=>
      [item.title,states[item.state],item.available,(item.priceMinor/100).toFixed(2),item.version]
      .map(v=>'"'+String(v).replace(/^[=+@\s-]/,"'$&").replaceAll('"','""')+'"').join(','))
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob(['\ufeff商品,状态,可售库存,美元售价,版本\n'+csv.join('\n')],{type:'text/csv'}))
    link.download='商品清单.csv';link.click();URL.revokeObjectURL(link.href)
  }
  const listing=current==='product'&&!detail&&!editing
  const back=()=>navigate('product')
  return <main className="workspace">
    <header className="topbar">
      <button className="mobile" aria-label="导航菜单" aria-expanded={menu} onClick={()=>expand(!menu)}><Icon name="menu"/></button>
      <div className="brand"><i aria-hidden="true"/>Field Supply</div>
      <form className="search" onSubmit={e=>{
        e.preventDefault();if(busy)return;back();void run(()=>load(0,undefined,{...filter,state:'ALL',q:query.trim()}))
      }}><Icon name="search"/><input aria-label="搜索商品" placeholder="搜索商品名称或 SKU" value={query} maxLength={100}
        onChange={e=>search(e.target.value)}/><button disabled={busy} aria-label="搜索"><Icon name="arrow"/></button></form>
      <div className="identity"><span>商</span>商家工作台</div>
      <button aria-label="退出登录" title="退出登录" onClick={exit}><Icon name="exit"/></button>
    </header>
    <nav className={'rail'+(menu?' open':'')} aria-label="主导航">
      {(Object.keys(pages) as (keyof typeof pages)[]).map(key=><button key={key} aria-current={current===key?'page':undefined}
        onClick={()=>navigate(key)}><Icon name={key}/>{pages[key]}</button>)}
      <small>销售渠道</small><a href="/shop/index.html" target="_blank" rel="noreferrer"><Icon name="shop"/>在线商店<Icon name="external"/></a>
    </nav>
    <div className="content">
      <div className="pageTitle">
        <h1><Icon name={current}/>{extra?pages[extra]:listing?'商品':copy?'智能选品':orders?'订单':inbox?'客服中心':editing?'新建商品':'商品详情'}</h1>
        {listing?<div className="actions">
          <button className="sub" onClick={exportRows} disabled={!rows.length}><Icon name="download"/>{checked.length?'导出所选':'导出本页'}</button>
          <button disabled={busy||!currency} onClick={()=>{edit(true);setDraftId(crypto.randomUUID());setCount(1);setMessage('')}}>＋ 新建商品</button>
        </div>:!inbox&&<button className="plain" onClick={back}>返回商品</button>}
      </div>
      <p role="status">{message || error || (busy?'正在同步…':'')}</p>
      {extra?<Operations key={extra} view={extra} expired={expired} go={navigate} show={id=>{back();void run(()=>load(page,id))}}/>:
       inbox?<Inbox waiting={orderFilter==='WAITING'} close={()=>showInbox(false)} expired={expired}/>:
       copy?<CopyDesk pendingOnly={orderFilter==='PENDING'} expired={expired} created={id=>{showCopy(false);void run(()=>load(0,id))}}/>:
       orders?<Orders initial={orderFilter} expired={expired}/>:<fieldset disabled={busy} className="catalog">
      {listing?<div className="sheet">
        <div className="tools">
          <div className="tabs">{Object.entries({CURRENT:'店铺商品',ALL:'全部',...states,TEST:'测试样例'}).map(([key,label])=>
            <button key={key} aria-pressed={filter.state===key} onClick={()=>run(()=>load(0,undefined,{...filter,state:key}))}>{label}</button>)}</div>
          <div className="actions"><select aria-label="排序" value={filter.sort} onChange={e=>run(()=>load(0,undefined,{...filter,sort:e.target.value}))}>
            <option value="new">最新添加</option><option value="stock">库存从低到高</option><option value="price">售价从低到高</option>
          </select><button className="plain" title="刷新" aria-label="刷新" onClick={()=>run(()=>load(page))}><Icon name="refresh"/></button></div>
        </div>
        {filter.q&&<button className="sub chip" onClick={()=>{search('');void run(()=>load(0,undefined,{...filter,q:''}))}}>搜索「{filter.q}」 ×</button>}
        <table><thead><tr><th><input type="checkbox" aria-label="全选本页" checked={!!rows.length&&checked.length===rows.length}
          onChange={e=>check(e.target.checked?rows.map(r=>r.id):[])}/></th>
          <th>商品</th><th>状态</th><th>库存</th><th>售价（美元）</th><th>来源</th></tr></thead>
          <tbody>{rows.map(row=>{
            const name=/^[A-F0-9]{16}$/.test(row.title)?'测试商品 #'+row.id:row.title.replace(/^(Arc Desk Lamp|Lamp) [A-F0-9]{12,16}( v2)?$/, '$1 · 测试 #'+row.id)
            return <tr key={row.id} className={checked.includes(row.id)?'checked':''}>
              <td><input type="checkbox" aria-label={'选择 '+name} checked={checked.includes(row.id)}
                onChange={e=>check(e.target.checked?[...checked,row.id]:checked.filter(i=>i!==row.id))}/></td>
              <td><button className="product" title={row.title} onClick={()=>run(async()=>setDetail(await request('/'+row.id)))}>
                <i className="thumb"><Icon name="product"/><img loading="lazy" alt=""
                  onLoad={e=>{if(e.currentTarget.naturalWidth>1)e.currentTarget.style.opacity='1'}}
                  key={row.version} src={'/api/admin/products/'+row.id+'/image?version='+row.version}/></i>
                <span>{name}</span></button></td>
              <td><span className={'badge '+row.state}>{states[row.state]}</span></td>
              <td>{row.available} 件可售<small>{row.variants} 个规格</small></td>
              <td>${(row.priceMinor/100).toFixed(2)}{row.variants>1?' 起':''}</td>
              <td>{row.origin==='cj'?'CJ 货源':row.origin==='agent'?'智能选品':row.origin==='demo'?'演示商品':'手动添加'}</td>
            </tr>
          })}</tbody></table>
        {!rows.length&&!busy&&<p className="empty">没有符合条件的商品，请更换筛选条件。</p>}
        <footer><small>共 {total} 件商品{checked.length?' · 已选 '+checked.length+' 件':''}</small>
        <div className="actions"><button className="plain" disabled={!page} onClick={()=>run(()=>load(page-1))}>上一页</button>
          <span>{page+1} / {Math.max(1,Math.ceil(total/20))}</span>
          <button className="plain" disabled={(page+1)*20>=total} onClick={()=>run(()=>load(page+1))}>下一页</button></div></footer>
      </div>:<section>
      {detail&&<button className="plain" onClick={()=>run(()=>load(page,detail.id))}>刷新</button>}
        {detail ? <>
          <div className="summary"><img src={'data:image/png;base64,'+detail.image} alt={detail.title}/>
            <div><strong>{states[detail.state]}　版本 {detail.version}</strong><h2>{detail.title}</h2>
              <p>{detail.description}</p></div></div>
          <h3>店铺展示</h3>
          <form className="displaySettings" key={detail.id} onSubmit={e=>{
            e.preventDefault()
            const data=new FormData(e.currentTarget)
            void run(async()=>{
              await request('/'+detail.id+'/display',{version:detail.version,category:data.get('category'),featured:data.has('featured')},'PUT')
              await load(page,detail.id)
              setMessage('分类和推荐已保存')
            })
          }}>
            <label>商品分类<select defaultValue={detail.category} name="category">
              <option value="desk">桌面收纳</option><option value="pens">笔筒与笔袋</option><option value="cable">理线与数码收纳</option>
              <option value="stands">设备支架</option><option value="lighting">桌面照明</option><option value="other">其他</option>
            </select></label>
            <label><input type="checkbox" defaultChecked={!!detail.featured} name="featured"/> 首页推荐</label>
            <button className="plain">保存展示设置</button>
          </form>
          <Gallery key={detail.id+'-'+detail.version} product={detail} expired={expired}/>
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
            <div><b>{v.label.replace(/ · (Supplier stock|CJ warehouse)$/,'')}</b>
              <details className="skudetail"><summary>规格编号</summary><small>{v.sku}</small></details></div>
            <div>{detail.currency} {(v.priceMinor/100).toFixed(2)}<small>可售 {v.available}</small></div>
            {v.supply?<div className="cj-stock">
              <b>{v.origin==='US'?'美国':'中国'} · {v.supply==='FACTORY'?'工厂库存':'CJ 仓现货'}</b>
              <small>CJ 仓 {v.warehouseQty??'—'} · 工厂 {v.factoryQty??'—'} · 本店在库 {v.onHand}</small>
              <small>{v.syncedAt?'上次同步 '+new Date(v.syncedAt).toLocaleString('zh-CN'):'等待首次同步'}</small>
              {v.syncError&&<small role="alert">同步异常，保留原值 · {v.syncError}</small>}
            </div>:<><label>在库<input required name="onHand" type="number" min="0" max="2147483647" defaultValue={v.onHand}/></label>
            <button className="plain">更新库存</button></>}
          </form>)}
          <footer>
            {detail.state==='DRAFT' && <button onClick={()=>change('approve',detail.version)}>审核通过</button>}
            {detail.state==='RETIRED'&&!live&&<button onClick={()=>change('reapprove',detail.version)}>重新审核通过</button>}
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
          <small>保存草稿后，可在商品详情中添加和调整附图。</small>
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
      </section>}
    </fieldset>}
    </div>
  </main>
}

import OrderSummary,{type Receipt} from '../../OrderSummary'
import Studio from './Studio'
import React, {useEffect, useState} from 'react'
import Support, {OrderHelp,orderLabel} from './Support'
import {createRoot} from 'react-dom/client'
import Checkout, {type Order} from './Checkout'
import './store.css'
import './conversation.css'

type Product = {category:string,featured:boolean,available:number,id:number,title:string,priceMinor:number}
type Variant = {sku:string,label:string,available:number,priceMinor:number}
type Detail = Product & {photos:number[],description:string,image:string,variants:Variant[]}
type Line = Variant & {title:string,quantity:number}
type Cart = {version:number,items:Line[]}
type Address = {id:string,recipient:string,street:string,unit:string,city:string,state:string,zip:string}
const usd = (cents:number) => (cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'})
const products = '/api/store/products'
const buyer = '/api/buyer'
const session = buyer+'/sessions'
const empty:Cart = {version:0,items:[]}

const categories:Record<string,string>={desk:'桌面用品',cable:'线材收纳',pens:'笔筒与笔袋',stands:'支架与增高架',lighting:'台灯'}
const defaults={category:'',sort:'featured',available:false}
function Store() {
  const [options,setOptions]=useState(defaults)
  const [more,setMore]=useState(false)
  const [photo,setPhoto]=useState(0)
  const [policy,setPolicy]=useState(false)
  const [receipt,showReceipt]=useState<Receipt>()
  const [orderNumber,findOrder]=useState('')
  const [orders,setOrders] = useState<Order[]>([])
  const [passwordMin,setPasswordMin] = useState(12)
  const [account,setAccount] = useState('')
  const [cart,setCart] = useState<Cart>(empty)
  const [addresses,setAddresses] = useState<Address[]>([])
  const [items,setItems] = useState<Product[]>([])
  const [detail,setDetail] = useState<Detail>()
  const [panel,setPanel] = useState(document.body.hasAttribute('data-unavailable')?'unavailable':'shop')
  const [page,setPage] = useState(0)
  const [query,setQuery] = useState('')
  const [busy,setBusy] = useState(true)
  const [notice,setNotice] = useState('')
  const [editing,edit] = useState<Address>()
  const [addressId,newId] = useState(()=>crypto.randomUUID())

  const [chat,setChat]=useState(location.hash==='#support')
  useEffect(()=>{
    function sync(){
      const opening=location.hash==='#support'
      setChat(opening)
      if(detail && (opening || chat)){
        setNotice('')
        setPanel(opening&&!account?'login':'detail')
      }
    }
    window.addEventListener('hashchange',sync)
    return ()=>window.removeEventListener('hashchange',sync)
  },[detail,account,chat])
  function leaveChat(){
    if(history.state?.fromItem) history.back()
    else {history.replaceState(null,'',location.pathname+location.search);setChat(false);setPanel('detail');setNotice('')}
  }
  function clear() {
    setAccount('')
    setCart(empty)
    setOrders([])
    showReceipt(undefined)
    findOrder('')
    if(!chat) setDetail(undefined)
    setAddresses([])
    edit(undefined)
    newId(crypto.randomUUID())
    setPanel('login')
  }

  async function api(path:string,method='GET',data?:unknown) {
    const res = await fetch(path,{method,headers:{'Content-Type':'application/json','X-Shop-Request':'1'},
      body:JSON.stringify(data),cache:'no-store',
      signal:path.startsWith('/api/buyer/support/')?AbortSignal.timeout(method==='GET'?12000:45000):undefined})
    if (res.status===401) {
      clear()
      throw Error(path===session?'请检查用户名和密码。':'请重新登录。')
    }
    if (!res.ok) throw Error(res.status===409 ? (path.endsWith('/accounts')?'该用户名已被使用。':'库存已变动，请重新打开购物车。') :
      res.status===429?'操作频繁，请稍后再试。':res.status===404?'该商品已下架。':
      res.status===400?'请检查填写内容后重试。':'服务暂不可用，请稍后重试。')
    return res.headers.get('content-type')?.includes('json') ? res.json() : undefined
  }

  async function run(work:()=>Promise<void>) {
    setBusy(true)
    setNotice('')
    try { await work() }
    catch (e) { setNotice(e instanceof Error?e.message:'请重试。') }
    finally { setBusy(false) }
  }

  async function browse(term='',index=0,next=defaults) {
    const params=new URLSearchParams()
    if(term)params.set('q',term)
    if(index)params.set('page',String(index))
    if(next.category)params.set('category',next.category)
    if(next.sort!=='featured')params.set('sort',next.sort)
    if(next.available)params.set('available','true')
    const url='/shop/index.html'+(params.size?'?'+params:'')
    if(location.pathname.startsWith('/shop/products/')) {
      location.assign(url)
      return
    }
    const res=await fetch(products+'?'+params)
    if(!res.ok)throw Error('商品加载失败，请返回全部商品重试。')
    const list=await res.json()
    setMore(res.headers.get('X-Has-Next')==='true')
    setItems(list)
    const returning=location.hash==='#collection'
    history.replaceState(null,'',url)
    if(returning)requestAnimationFrame(()=>document.getElementById('collection')?.scrollIntoView())
    setOptions(next)
    setGuide(false)
    setQuery(term)
    setPage(index)
    setPanel('shop')
  }

  function backToShop() {
    const source=document.referrer && new URL(document.referrer)
    if(source && source.origin===location.origin && source.pathname==='/shop/index.html'){
      location.assign('/shop/index.html'+source.search+'#collection')
    } else open('shop')
  }

  function filter(next:typeof defaults) {
    const previous=options
    setOptions(next)
    void run(async()=>{
      try { await browse(query,0,next) }
      catch(error){setOptions(previous);throw error}
    })
  }

  async function restore() {
    const result = await api(session+'/current')
    setAccount(result.handle)
    setCart(await api(buyer+'/cart'))
  }

  useEffect(()=>{void run(async()=>{
    const match=location.pathname.match(/^\/shop\/products\/([1-9]\d*)$/)
    if(match && !document.body.hasAttribute('data-unavailable')) {
      setDetail(await api(products+'/'+match[1]))
      setPanel('detail')
    } else if(!match) {
      const p=new URLSearchParams(location.search)
      const category=p.get('category')||''
      const sort=p.get('sort')||''
      await browse(p.get('q')?.slice(0,100),Math.max(0,Number(p.get('page'))|0),{
        category:Object.hasOwn(categories,category)?category:'',sort:['low','high','new'].includes(sort)?sort:'featured',available:p.get('available')==='true'})
    }
    const status = await fetch(session+'/current',{cache:'no-store'})
    setPasswordMin(status.headers.get('X-Password-Min-Length')==='6'?6:12)
    if (status.ok) await restore()
    else if(match && !document.body.hasAttribute('data-unavailable') && location.hash==='#support')setPanel('login')
  })},[])

  async function showOrders(number='') {
    const list=await api(buyer+'/orders'+(number?'?number='+number:''))
    findOrder(number)
    showReceipt(undefined)
    setOrders(list)
    setCart(await api(buyer+'/cart'))
    setPanel('orders')
  }

  function act(id:number,action:string) {
    void run(async()=>{
      await api(buyer+'/orders/'+id+'/'+action,'POST')
      await showOrders(orderNumber)
    })
  }

  function open(destination:string) {
    void run(async()=>{
      if (destination==='shop') return browse()
      if (!account) {setPanel('login');return}
      if (destination==='cart') {
        setCart(await api(buyer+'/cart'))
        setAddresses(await api(buyer+'/addresses'))
      }
      if (destination==='addresses') {
        setAddresses(await api(buyer+'/addresses'))
        edit(undefined)
        newId(crypto.randomUUID())
      }
      setPanel(destination)
    })
  }

  function number(sku:string, quantity:number) {
    void run(async()=>{
      if (!account) {setPanel('login');return}
      setCart(await api(buyer+'/cart/items/'+sku,'PUT',{version:cart.version,quantity}))
      setAddresses(await api(buyer+'/addresses'))
      setPanel('cart')
    })
  }

  const submit = (work:(data:FormData)=>Promise<void>) => (e:React.FormEvent<HTMLFormElement>)=>{
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    void run(()=>work(data))
  }

  const [guide,setGuide]=useState(false)
  const filtered=!!(query||options.category||options.available||options.sort!=='featured')
  const home=panel==='shop'&&!filtered&&page===0&&items.length>0
  useEffect(()=>{window.scrollTo(0,0)},[panel,query,page,options.category])
  const unavailable=cart.items.some(l=>l.available<l.quantity)
  const signup = panel==='register'
  if(chat && detail && account && panel==='detail') return <Support key={account+':'+detail.id}
    product={detail.id} title={detail.title} price={usd(Math.min(...detail.variants.map(v=>v.priceMinor)))}
    multiple={new Set(detail.variants.map(v=>v.priceMinor)).size>1} api={api} back={leaveChat}/>
  return <fieldset disabled={busy} className={home?'home':''}>
    <div className="banner">美国站 &nbsp; · &nbsp; 仅支持模拟结算</div>
    <header>
          <form key={query} className="search" onSubmit={submit(async data=>browse(String(data.get('q')).trim()))}>
            <input name="q" aria-label="搜索商品" placeholder="搜索商品" maxLength={100} defaultValue={query}/>
            <button>搜索</button>
          </form>
      <button className="brand" onClick={()=>{open('shop');window.scrollTo(0,0)}}><i aria-hidden="true"/>Field Supply</button>
      <nav aria-label="账户与购物车">
        <button onClick={()=>open('addresses')}><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="7" r="4"/><path d="M4 22v-2a8 7 0 0 1 16 0v2"/></svg>{account?'我的账户':'登录'}</button>
        {account&&<button onClick={()=>run(showOrders)}>我的订单</button>}
        <button onClick={()=>open('cart')}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h16l1 15H3L4 7ZM8 9V6a4 4 0 0 1 8 0v3"/></svg>购物车 ({cart.items.reduce((s,l)=>s+l.quantity,0)})</button>
      </nav>
    </header>
    <nav className="categories" aria-label="浏览商品">
      <button onClick={()=>home?document.getElementById('collection')?.scrollIntoView():open('shop')}>全部商品</button>
      {Object.entries(categories).map(([key,label])=><button key={key} aria-pressed={options.category===key&&panel==='shop'} onClick={()=>run(()=>browse('',0,{...defaults,category:key}))}>{label}</button>)}
      <button aria-expanded={guide} onClick={()=>setGuide(!guide)}>选购指南</button>
    </nav>
    {guide&&<aside><h2>如何整理桌面</h2><p>把常用的笔放在手边，备用线材集中收纳，用增高架腾出显示器下方的空间。</p><p>美国站以美元计价。提交测试订单前请核对运费，系统不会实际扣款或发货。</p><button onClick={()=>setGuide(false)}>关闭指南</button></aside>}
    <main className={panel}>
      {home&&<Studio/>}
      <div role="status">{notice || (busy?'加载中…':'')}</div>
      {panel==='shop' && <>
        <div className="heading" id="collection"><h2>{query?'搜索结果':categories[options.category]||'全部商品'}</h2>
          <div className="filters">
            <label><input type="checkbox" checked={options.available} onChange={e=>filter({...options,available:e.target.checked})}/> 仅看有货</label>
            <select aria-label="商品排序" value={options.sort} onChange={e=>filter({...options,sort:e.target.value})}>
              <option value="featured">精选优先</option><option value="new">最新上架</option>
              <option value="low">价格从低到高</option><option value="high">价格从高到低</option>
            </select>
          </div>
          {filtered&&<button onClick={()=>open('shop')}>清除筛选</button>}
        </div>
        <div className="grid">{items.map(p=><a className="tile" key={p.id} href={'/shop/products/'+p.id}>
          <img loading="lazy" src={products+'/'+p.id+'/image'} alt=""/>{(p.featured||!p.available)&&<span className="flag">{p.available?'精选':'已售罄'}</span>}<div><b>{p.title}</b><span>{usd(p.priceMinor)}</span></div></a>)}</div>
        {!busy&&!items.length&&<p className="empty">{filtered?'没有匹配的商品，请换个关键词试试。':'暂无在售商品。'}</p>}
        <nav>{page>0&&<button onClick={()=>run(()=>browse(query,page-1,options))}>上一页</button>}
          {more&&<button onClick={()=>run(()=>browse(query,page+1,options))}>下一页</button>}</nav>
      </>}
      {panel==='unavailable' && <div className="empty">
        <h1>商品已下架</h1>
        <p>该商品已下架，请浏览其他商品。</p>
        <a className="solid" href="/shop/index.html">返回店铺</a>
      </div>}
      {panel==='detail' && detail && <article>
        <div className="gallery">
          <img alt={detail.title} src={photo?products+'/'+detail.id+'/image?slot='+photo:'data:image/png;base64,'+detail.image}/>
          {!!detail.photos?.length&&<><div>{[0,...detail.photos].map(slot=><button key={slot} aria-label={'查看图片 '+(slot+1)} aria-pressed={photo===slot} onClick={()=>setPhoto(slot)}>
            <img src={products+'/'+detail.id+'/image?slot='+slot} alt=""/></button>)}</div>
            <small>图片可能展示其他颜色或配件，请以可选规格为准。</small></>}
        </div>
        <div><button className="crumb" onClick={backToShop}>← 返回店铺</button><h1>{detail.title}</h1><p>{detail.description}</p><h2>选择规格</h2>
          {detail.variants.map(v=>{
            const n=cart.items.find(l=>l.sku===v.sku)?.quantity??0
            return <div className="line" key={v.sku}><b><span>{v.label.replace(/ · (Supplier stock|CJ warehouse)$/,'')}</span><small>{v.available>0?v.available+' 件可售':'无货'}</small></b><span>{usd(v.priceMinor)}</span>
              <button className="solid" disabled={n>=Math.min(99,v.available)} onClick={()=>number(v.sku,n+1)}>
                {!v.available?'已售罄':!account?'登录后加购':n>=Math.min(99,v.available)?'已达限购数量':'加入购物车'}</button></div>
          })}
          <button className="askItem" aria-label={account?'咨询商品':'登录后咨询客服'} onClick={()=>{
            history.pushState({fromItem:true},'', '#support')
            setChat(true)
            if(!account)setPanel('login')
          }}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 18a9 9 0 1 1 4 2l-6 1zM8 10h8m-8 4h5"/></svg>
            <span><b>{account?'咨询商品':'登录后咨询客服'}</b><small>商品详情、订单进度与售后咨询</small></span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
          </button>
        </div></article>}
      {(panel==='login'||signup)&&<form className="narrow" onSubmit={submit(async data=>{
        const credentials=Object.fromEntries(data)
        if (signup) await api(buyer+'/accounts','POST',credentials)
        await api(session,'POST',credentials)
        await restore()
        if (detail) setPanel('detail')
        else await browse()
      })}>{chat&&detail&&<button type="button" className="crumb" onClick={leaveChat}>← 返回商品</button>}<h1>{signup?'注册':'登录'}</h1>
        <label>用户名<input name="handle" required autoComplete="username" pattern="[A-Za-z0-9_\-]{3,40}" title="3–40 位英文字母、数字、下划线或连字符"/></label>
        <label>密码<input name="password" type="password" required autoComplete={signup?'new-password':'current-password'} minLength={passwordMin} maxLength={128}/></label>
        {signup&&<small>密码长度为 {passwordMin}–128 个字符。</small>}
        <button className="solid">{signup?'注册':'登录'}</button>
        <button type="button" onClick={()=>{setNotice('');setPanel(signup?'login':'register')}}>{signup?'返回登录':'注册新账户'}</button>
      </form>}
      {panel==='cart' && <><h1>购物车</h1>
        {!cart.items.length&&<p>购物车是空的。</p>}
        {cart.items.map(l=><div className="line" key={l.sku}>
          <b>{l.title||l.sku} <small>{l.label}</small>
            {l.quantity>l.available&&<small className="stockWarning">{l.available?'仅剩 '+l.available+' 件，请减少数量后继续。':'商品已缺货，请移除后继续。'}</small>}</b>
          <span>{l.available<l.quantity?'暂不可用':usd(l.quantity*l.priceMinor)}</span>
          <nav><button aria-label="减少数量" disabled={l.quantity===1||!l.available} onClick={()=>number(l.sku,Math.min(l.available,l.quantity-1))}>−</button>
            {l.quantity}<button aria-label="增加数量" disabled={l.quantity>=Math.min(99,l.available)} onClick={()=>number(l.sku,l.quantity+1)}>+</button>
            <button onClick={()=>number(l.sku,0)}>移除</button></nav></div>)}
        {unavailable&&<button className="refreshBag" onClick={()=>open('cart')}>刷新库存</button>}
        {!!cart.items.length&&!unavailable&&<div className="bagTotal"><b>商品小计</b><strong>{usd(cart.items.reduce((sum,l)=>sum+l.priceMinor*l.quantity,0))}</strong></div>}
        {!!cart.items.length&&!unavailable && <Checkout key={cart.version} version={cart.version} addresses={addresses}
          usd={usd} api={api} run={run} manage={()=>open('addresses')} done={showOrders}/>}
        <button onClick={()=>open('shop')}>继续购物</button></>}
      {panel==='orders' && <><h1>我的订单</h1>
        <form key={orderNumber} className="order-lookup" onSubmit={submit(async data=>{
          const n=String(data.get('number')).trim().replace(/^#/,'')
          if(n&&!/^[1-9][0-9]{0,14}$/.test(n))throw Error('请输入有效的订单号。')
          await showOrders(n)
        })}>
          <input type="search" name="number" aria-label="订单号" placeholder="订单号" defaultValue={orderNumber}/>
          <button className="solid">查询订单</button>
          {orderNumber&&<button type="button" onClick={()=>run(showOrders)}>全部订单</button>}
        </form>
        {!orders.length && <p>{orderNumber?'未找到订单，请核对订单号。':'暂无订单。'}</p>}
        {orders.map(o=><div className="line" key={o.id}>
          <b>订单 #{o.id}</b><span>{usd(o.totalMinor)}</span><span>{orderLabel(o.status)}</span>
          {o.tracking && receipt?.id!==o.id && <span>物流单号 {o.tracking}</span>}
          <button aria-expanded={receipt?.id===o.id} onClick={()=>run(async()=>{
            showReceipt(receipt?.id===o.id?undefined:await api(buyer+'/orders/'+o.id))
          })}>{receipt?.id===o.id?'收起详情':'查看详情'}</button>
          <OrderHelp key={o.status} id={o.id} api={api}/>
          {o.status==='PENDING' && <>
            <button className="solid" onClick={()=>act(o.id,'test-payment')}>模拟付款</button>
            <button onClick={()=>act(o.id,'cancel')}>取消订单</button></>}
          {o.status==='SHIPPED' && <button onClick={()=>act(o.id,'complete')}>确认收货</button>}
          {receipt?.id===o.id&&<OrderSummary order={receipt}/>}
        </div>)}</>}
      {panel==='addresses' && <><div className="heading"><h1>收货地址</h1>
        <button onClick={()=>run(async()=>{await api(session+'/current','DELETE');clear()})}>退出登录</button></div>
        <article><div><strong>{account}</strong>
          {addresses.map(a=><div key={a.id} className="line"><p>{a.recipient}<br/>{a.street} {a.unit}<br/>{a.city}, {a.state} {a.zip}</p>
            <button onClick={()=>edit(a)}>编辑</button></div>)}</div>
          <form className="narrow" key={editing?.id||addressId} onSubmit={submit(async data=>{
            const input=Object.fromEntries(data)
            await api(buyer+'/addresses/'+(editing?.id||addressId),'PUT',{...input,state:String(input.state).toUpperCase(),country:'US'})
            setAddresses(await api(buyer+'/addresses'))
            edit(undefined);newId(crypto.randomUUID());setNotice('地址已保存。')
          })}><h2>{editing?'编辑地址':'新增美国收货地址'}</h2>
            {([['recipient','收件人姓名','name',100],['street','街道地址','address-line1',140],
              ['unit','公寓或房间号（选填）','address-line2',64],['city','城市','address-level2',80],
              ['state','州（两位字母）','address-level1',2],['zip','邮政编码','postal-code',10]] as const).map(([name,label,auto,max])=>
              <label key={name}>{label}<input name={name} defaultValue={editing?.[name]} required={name!=='unit'}
                autoComplete={auto} maxLength={max} pattern={name==='zip'?'[0-9]{5}(-[0-9]{4})?':name==='state'?'[a-zA-Z]{2}':undefined}/></label>)}
            <button className="solid">保存地址</button>
            {editing&&<button type="button" onClick={()=>edit(undefined)}>取消</button>}
          </form></article></>}
    </main><footer><b>Field Supply</b>
      <button aria-expanded={policy} onClick={()=>setPolicy(!policy)}>配送与退货</button>
      <span>美国 · 美元</span></footer>
    {policy&&<aside><h2>配送与退货</h2><p>美国站测试订单统一收取 5 美元模拟运费。不会实际扣款或发货，无需退货。</p><button onClick={()=>setPolicy(false)}>关闭</button></aside>}
  </fieldset>
}
createRoot(document.getElementById('root')!).render(<Store/>)

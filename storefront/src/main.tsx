import OrderSummary,{type Receipt} from '../../OrderSummary'
import Studio from './Studio'
import React, {useEffect, useState} from 'react'
import Support, {OrderHelp} from './Support'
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

const categories:Record<string,string>={desk:'Desk essentials',cable:'Cable storage',pens:'Pen holders & cases',stands:'Stands & risers',lighting:'Desk lamps'}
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
      throw Error(path===session?'Check your username and password.':'Please sign in again.')
    }
    if (!res.ok) throw Error(res.status===409 ? (path.endsWith('/accounts')?'Username already taken.':'Availability changed. Reopen your cart to refresh.') :
      res.status===429?'Too many attempts. Try again in a minute.':res.status===404?'This item is no longer available.':
      res.status===400?'Check your entries and try again.':'Service unavailable. Please try again.')
    return res.headers.get('content-type')?.includes('json') ? res.json() : undefined
  }

  async function run(work:()=>Promise<void>) {
    setBusy(true)
    setNotice('')
    try { await work() }
    catch (e) { setNotice(e instanceof Error?e.message:'Please try again.') }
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
    if(!res.ok)throw Error('Unable to load this collection. Try Shop to start again.')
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
    <div className="banner">U.S. storefront &nbsp; · &nbsp; Demo checkout only</div>
    <header>
          <form key={query} className="search" onSubmit={submit(async data=>browse(String(data.get('q')).trim()))}>
            <input name="q" aria-label="Search products" placeholder="Search products" maxLength={100} defaultValue={query}/>
            <button>Search</button>
          </form>
      <button className="brand" onClick={()=>{open('shop');window.scrollTo(0,0)}}><i aria-hidden="true"/>Field Supply</button>
      <nav aria-label="Account and bag">
        <button onClick={()=>open('addresses')}><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="7" r="4"/><path d="M4 22v-2a8 7 0 0 1 16 0v2"/></svg>{account?'Account':'Sign in'}</button>
        {account&&<button onClick={()=>run(showOrders)}>Orders</button>}
        <button onClick={()=>open('cart')}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h16l1 15H3L4 7ZM8 9V6a4 4 0 0 1 8 0v3"/></svg>Bag ({cart.items.reduce((s,l)=>s+l.quantity,0)})</button>
      </nav>
    </header>
    <nav className="categories" aria-label="Browse">
      <button onClick={()=>home?document.getElementById('collection')?.scrollIntoView():open('shop')}>Shop</button>
      {Object.entries(categories).map(([key,label])=><button key={key} aria-pressed={options.category===key&&panel==='shop'} onClick={()=>run(()=>browse('',0,{...defaults,category:key}))}>{label}</button>)}
      <button aria-expanded={guide} onClick={()=>setGuide(!guide)}>Buying guide</button>
    </nav>
    {guide&&<aside><h2>Organizing your desk</h2><p>Keep everyday pens within reach, group spare cables in a case and use a riser to free up space under your screen.</p><p>Shopping in the United States? Prices are in USD. Review shipping costs before placing a test order. No payment or delivery takes place.</p><button onClick={()=>setGuide(false)}>Close guide</button></aside>}
    <main className={panel}>
      {home&&<Studio/>}
      <div role="status">{notice || (busy?'Loading…':'')}</div>
      {panel==='shop' && <>
        <div className="heading" id="collection"><h2>{query?'Search results':categories[options.category]||'The collection'}</h2>
          <div className="filters">
            <label><input type="checkbox" checked={options.available} onChange={e=>filter({...options,available:e.target.checked})}/> In stock only</label>
            <select aria-label="Sort products" value={options.sort} onChange={e=>filter({...options,sort:e.target.value})}>
              <option value="featured">Featured first</option><option value="new">Newest first</option>
              <option value="low">Price: low to high</option><option value="high">Price: high to low</option>
            </select>
          </div>
          {filtered&&<button onClick={()=>open('shop')}>Clear search</button>}
        </div>
        <div className="grid">{items.map(p=><a className="tile" key={p.id} href={'/shop/products/'+p.id}>
          <img loading="lazy" src={products+'/'+p.id+'/image'} alt=""/>{(p.featured||!p.available)&&<span className="flag">{p.available?'Our pick':'Sold out'}</span>}<div><b>{p.title}</b><span>{usd(p.priceMinor)}</span></div></a>)}</div>
        {!busy&&!items.length&&<p className="empty">{filtered?'No matches. Try another search.':'No products available right now.'}</p>}
        <nav>{page>0&&<button onClick={()=>run(()=>browse(query,page-1,options))}>Previous</button>}
          {more&&<button onClick={()=>run(()=>browse(query,page+1,options))}>Next</button>}</nav>
      </>}
      {panel==='unavailable' && <div className="empty">
        <h1>Item unavailable</h1>
        <p>This item is no longer available. Browse the collection to find another option.</p>
        <a className="solid" href="/shop/index.html">Back to shop</a>
      </div>}
      {panel==='detail' && detail && <article>
        <div className="gallery">
          <img alt={detail.title} src={photo?products+'/'+detail.id+'/image?slot='+photo:'data:image/png;base64,'+detail.image}/>
          {!!detail.photos?.length&&<><div>{[0,...detail.photos].map(slot=><button key={slot} aria-label={'View photo '+(slot+1)} aria-pressed={photo===slot} onClick={()=>setPhoto(slot)}>
            <img src={products+'/'+detail.id+'/image?slot='+slot} alt=""/></button>)}</div>
            <small>Photos may show other colors or accessories. Choose from the options listed.</small></>}
        </div>
        <div><button className="crumb" onClick={backToShop}>← Back to shop</button><h1>{detail.title}</h1><p>{detail.description}</p><h2>Choose an option</h2>
          {detail.variants.map(v=>{
            const n=cart.items.find(l=>l.sku===v.sku)?.quantity??0
            return <div className="line" key={v.sku}><b><span>{v.label.replace(/ · (Supplier stock|CJ warehouse)$/,'')}</span><small>{v.available>0?v.available+' available':'Out of stock'}</small></b><span>{usd(v.priceMinor)}</span>
              <button className="solid" disabled={n>=Math.min(99,v.available)} onClick={()=>number(v.sku,n+1)}>
                {!v.available?'Sold out':!account?'Sign in to add':n>=Math.min(99,v.available)?'Limit reached':'Add to bag'}</button></div>
          })}
          <button className="askItem" aria-label={account?'Ask about this item':'Sign in for product support'} onClick={()=>{
            history.pushState({fromItem:true},'', '#support')
            setChat(true)
            if(!account)setPanel('login')
          }}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 18a9 9 0 1 1 4 2l-6 1zM8 10h8m-8 4h5"/></svg>
            <span><b>{account?'Ask about this item':'Sign in for product support'}</b><small>Product details, order status &amp; store support</small></span>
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
      })}>{chat&&detail&&<button type="button" className="crumb" onClick={leaveChat}>← Back to item</button>}<h1>{signup?'Create account':'Sign in'}</h1>
        <label>Username<input name="handle" required autoComplete="username" pattern="[A-Za-z0-9_\-]{3,40}" title="3–40 letters, digits, underscores or hyphens"/></label>
        <label>Password<input name="password" type="password" required autoComplete={signup?'new-password':'current-password'} minLength={passwordMin} maxLength={128}/></label>
        {signup&&<small>Use {passwordMin}–128 characters.</small>}
        <button className="solid">{signup?'Create account':'Sign in'}</button>
        <button type="button" onClick={()=>{setNotice('');setPanel(signup?'login':'register')}}>{signup?'Back to sign in':'Create an account'}</button>
      </form>}
      {panel==='cart' && <><h1>Your bag</h1>
        {!cart.items.length&&<p>Your bag is empty.</p>}
        {cart.items.map(l=><div className="line" key={l.sku}>
          <b>{l.title||l.sku} <small>{l.label}</small>
            {l.quantity>l.available&&<small className="stockWarning">{l.available?'Only '+l.available+' left. Reduce quantity to continue.':'Out of stock. Remove this item to continue.'}</small>}</b>
          <span>{l.available<l.quantity?'Unavailable':usd(l.quantity*l.priceMinor)}</span>
          <nav><button aria-label="Decrease" disabled={l.quantity===1||!l.available} onClick={()=>number(l.sku,Math.min(l.available,l.quantity-1))}>−</button>
            {l.quantity}<button aria-label="Increase" disabled={l.quantity>=Math.min(99,l.available)} onClick={()=>number(l.sku,l.quantity+1)}>+</button>
            <button onClick={()=>number(l.sku,0)}>Remove</button></nav></div>)}
        {unavailable&&<button className="refreshBag" onClick={()=>open('cart')}>Refresh availability</button>}
        {!!cart.items.length&&!unavailable&&<div className="bagTotal"><b>Subtotal</b><strong>{usd(cart.items.reduce((sum,l)=>sum+l.priceMinor*l.quantity,0))}</strong></div>}
        {!!cart.items.length&&!unavailable && <Checkout key={cart.version} version={cart.version} addresses={addresses}
          usd={usd} api={api} run={run} manage={()=>open('addresses')} done={showOrders}/>}
        <button onClick={()=>open('shop')}>Continue shopping</button></>}
      {panel==='orders' && <><h1>Your orders</h1>
        <form key={orderNumber} className="order-lookup" onSubmit={submit(async data=>{
          const n=String(data.get('number')).trim().replace(/^#/,'')
          if(n&&!/^[1-9][0-9]{0,14}$/.test(n))throw Error('Enter a valid order number.')
          await showOrders(n)
        })}>
          <input type="search" name="number" aria-label="Order number" placeholder="Order number" defaultValue={orderNumber}/>
          <button className="solid">Find order</button>
          {orderNumber&&<button type="button" onClick={()=>run(showOrders)}>All orders</button>}
        </form>
        {!orders.length && <p>{orderNumber?'No matching order. Check the order number.':'No orders yet.'}</p>}
        {orders.map(o=><div className="line" key={o.id}>
          <b>Order #{o.id}</b><span>{usd(o.totalMinor)}</span><span>{o.status}</span>
          {o.tracking && receipt?.id!==o.id && <span>Tracking {o.tracking}</span>}
          <button aria-expanded={receipt?.id===o.id} onClick={()=>run(async()=>{
            showReceipt(receipt?.id===o.id?undefined:await api(buyer+'/orders/'+o.id))
          })}>{receipt?.id===o.id?'Hide details':'View details'}</button>
          <OrderHelp key={o.status} id={o.id} api={api}/>
          {o.status==='PENDING' && <>
            <button className="solid" onClick={()=>act(o.id,'test-payment')}>Simulate payment</button>
            <button onClick={()=>act(o.id,'cancel')}>Cancel order</button></>}
          {o.status==='SHIPPED' && <button onClick={()=>act(o.id,'complete')}>Confirm receipt</button>}
          {receipt?.id===o.id&&<OrderSummary order={receipt}/>}
        </div>)}</>}
      {panel==='addresses' && <><div className="heading"><h1>Shipping addresses</h1>
        <button onClick={()=>run(async()=>{await api(session+'/current','DELETE');clear()})}>Sign out</button></div>
        <article><div><strong>{account}</strong>
          {addresses.map(a=><div key={a.id} className="line"><p>{a.recipient}<br/>{a.street} {a.unit}<br/>{a.city}, {a.state} {a.zip}</p>
            <button onClick={()=>edit(a)}>Edit</button></div>)}</div>
          <form className="narrow" key={editing?.id||addressId} onSubmit={submit(async data=>{
            const input=Object.fromEntries(data)
            await api(buyer+'/addresses/'+(editing?.id||addressId),'PUT',{...input,state:String(input.state).toUpperCase(),country:'US'})
            setAddresses(await api(buyer+'/addresses'))
            edit(undefined);newId(crypto.randomUUID());setNotice('Address saved.')
          })}><h2>{editing?'Edit address':'Add a US address'}</h2>
            {([['recipient','Full name','name',100],['street','Street address','address-line1',140],
              ['unit','Apartment or suite (optional)','address-line2',64],['city','City','address-level2',80],
              ['state','State (two letters)','address-level1',2],['zip','ZIP code','postal-code',10]] as const).map(([name,label,auto,max])=>
              <label key={name}>{label}<input name={name} defaultValue={editing?.[name]} required={name!=='unit'}
                autoComplete={auto} maxLength={max} pattern={name==='zip'?'[0-9]{5}(-[0-9]{4})?':name==='state'?'[a-zA-Z]{2}':undefined}/></label>)}
            <button className="solid">Save address</button>
            {editing&&<button type="button" onClick={()=>edit(undefined)}>Cancel</button>}
          </form></article></>}
    </main><footer><b>Field Supply</b>
      <button aria-expanded={policy} onClick={()=>setPolicy(!policy)}>Shipping & returns</button>
      <span>United States · USD</span></footer>
    {policy&&<aside><h2>Shipping & returns</h2><p>This US demo store uses a $5 flat shipping fee at checkout. Test orders never charge a card or ship a package. No return is needed.</p><button onClick={()=>setPolicy(false)}>Close</button></aside>}
  </fieldset>
}
createRoot(document.getElementById('root')!).render(<Store/>)

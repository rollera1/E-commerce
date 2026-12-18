import Studio from './Studio'
import React, {useEffect, useState} from 'react'
import Support, {OrderHelp} from './Support'
import {createRoot} from 'react-dom/client'
import Checkout, {type Order} from './Checkout'
import './store.css'

type Product = {id:number,title:string,priceMinor:number}
type Variant = {sku:string,label:string,available:number,priceMinor:number}
type Detail = Product & {description:string,image:string,variants:Variant[]}
type Line = Variant & {title:string,quantity:number}
type Cart = {version:number,items:Line[]}
type Address = {id:string,recipient:string,street:string,unit:string,city:string,state:string,zip:string}
const usd = (cents:number) => (cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'})
const products = '/api/store/products'
const buyer = '/api/buyer'
const session = buyer+'/sessions'
const empty:Cart = {version:0,items:[]}

function Store() {
  const [orders,setOrders] = useState<Order[]>([])
  const [account,setAccount] = useState('')
  const [cart,setCart] = useState<Cart>(empty)
  const [addresses,setAddresses] = useState<Address[]>([])
  const [items,setItems] = useState<Product[]>([])
  const [detail,setDetail] = useState<Detail>()
  const [panel,setPanel] = useState('shop')
  const [page,setPage] = useState(0)
  const [query,setQuery] = useState('')
  const [busy,setBusy] = useState(true)
  const [notice,setNotice] = useState('')
  const [editing,edit] = useState<Address>()
  const [addressId,newId] = useState(()=>crypto.randomUUID())

  function clear() {
    setAccount('')
    setCart(empty)
    setOrders([])
    setDetail(undefined)
    setAddresses([])
    edit(undefined)
    newId(crypto.randomUUID())
    setPanel('login')
  }

  async function api(path:string,method='GET',data?:unknown) {
    const res = await fetch(path,{method,headers:{'Content-Type':'application/json','X-Shop-Request':'1'},
      body:JSON.stringify(data),cache:'no-store'})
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

  async function browse(term='',index=0) {
    if(location.pathname.startsWith('/shop/products/')) {
      location.assign('/shop/index.html'+(term?'?q='+encodeURIComponent(term):''))
      return
    }
    setItems(await api(products+'?q='+encodeURIComponent(term)+'&page='+index))
    history.replaceState(null,'',location.pathname+(term?'?q='+encodeURIComponent(term):''))
    setQuery(term)
    setPage(index)
    setPanel('shop')
  }

  async function restore() {
    const result = await api(session+'/current')
    setAccount(result.handle)
    setCart(await api(buyer+'/cart'))
  }

  useEffect(()=>{void run(async()=>{
    const match=location.pathname.match(/^\/shop\/products\/([1-9]\d*)$/)
    if(match) {
      setDetail(await api(products+'/'+match[1]))
      setPanel('detail')
    } else await browse(new URLSearchParams(location.search).get('q')?.slice(0,100))
    const status = await fetch(session+'/current',{cache:'no-store'})
    if (status.ok) await restore()
  })},[])

  async function showOrders() {
    setOrders(await api(buyer+'/orders'))
    setCart(await api(buyer+'/cart'))
    setPanel('orders')
  }

  function act(id:number,action:string) {
    void run(async()=>{
      await api(buyer+'/orders/'+id+'/'+action,'POST')
      await showOrders()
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
  const home=panel==='shop'&&!query&&page===0&&items.length>0
  useEffect(()=>{window.scrollTo(0,0)},[panel,query,page])
  const signup = panel==='register'
  return <fieldset disabled={busy} className={home?'home':''}>
    <div className="banner">U.S. storefront &nbsp; · &nbsp; Demo checkout only</div>
    <header>
          <form key={query} className="search" onSubmit={submit(async data=>browse(String(data.get('q')).trim()))}>
            <input name="q" aria-label="Search products" placeholder="Search products" maxLength={100} defaultValue={query}/>
            <button>Search</button>
          </form>
      <button className="brand" onClick={()=>{open('shop');window.scrollTo(0,0)}}>Field Supply</button>
      <nav aria-label="Account and bag">
        <button onClick={()=>open('addresses')}><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="7" r="4"/><path d="M4 22v-2a8 7 0 0 1 16 0v2"/></svg>{account?'Account':'Sign in'}</button>
        {account&&<button onClick={()=>run(showOrders)}>Orders</button>}
        <button onClick={()=>open('cart')}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h16l1 15H3L4 7ZM8 9V6a4 4 0 0 1 8 0v3"/></svg>Bag ({cart.items.reduce((s,l)=>s+l.quantity,0)})</button>
      </nav>
    </header>
    <nav className="categories" aria-label="Browse">
      <button onClick={()=>home?document.getElementById('collection')?.scrollIntoView():open('shop')}>Shop</button>
      <button onClick={()=>run(()=>browse('Desk'))}>Desk essentials</button>
      <button onClick={()=>run(()=>browse('Cable'))}>Cable storage</button>
      <button onClick={()=>run(()=>browse('Pen'))}>Pen holders & cases</button>
      <button onClick={()=>run(()=>browse('Desk Lamp'))}>Desk lamps</button>

      <button aria-expanded={guide} onClick={()=>setGuide(!guide)}>Buying guide</button>
    </nav>
    {guide&&<aside><h2>Organizing your desk</h2><p>Keep everyday pens within reach, group spare cables in a case and use a riser to free up space under your screen.</p><p>Shopping in the United States? Prices are in USD. Review shipping costs before placing a test order. No payment or delivery takes place.</p><button onClick={()=>setGuide(false)}>Close guide</button></aside>}
    <main className={panel}>
      {home&&<Studio/>}
      <div role="status">{notice || (busy?'Loading…':'')}</div>
      {panel==='shop' && <>
        <div className="heading" id="collection"><h2>{query?'Search results':'The collection'}</h2>
          {query&&<button onClick={()=>open('shop')}>Clear search</button>}
        </div>
        <div className="grid">{items.map(p=><a className="tile" key={p.id} href={'/shop/products/'+p.id}>
          <img loading="lazy" src={products+'/'+p.id+'/image'} alt=""/><div><b>{p.title}</b><span>From {usd(p.priceMinor)}</span><em>View product ↗</em></div></a>)}</div>
        {!busy&&!items.length&&<p className="empty">{query?'No matches. Try another search.':'No products available right now.'}</p>}
        <nav>{page>0&&<button onClick={()=>run(()=>browse(query,page-1))}>Previous</button>}
          {items.length===20&&<button onClick={()=>run(()=>browse(query,page+1))}>Next</button>}</nav>
      </>}
      {panel==='detail' && detail && <article>
        <img alt={detail.title} src={'data:image/png;base64,'+detail.image}/>
        <div><h1>{detail.title}</h1><p>{detail.description}</p>
          {detail.variants.map(v=>{
            const n=cart.items.find(l=>l.sku===v.sku)?.quantity??0
            return <div className="line" key={v.sku}><b>{v.label}</b><span>{usd(v.priceMinor)}</span>
              <button className="solid" disabled={n>=Math.min(99,v.available)} onClick={()=>number(v.sku,n+1)}>
                {!v.available?'Sold out':!account?'Sign in to add':n>=Math.min(99,v.available)?'Limit reached':'Add to bag'}</button></div>
          })}
          {account?<Support key={account+':'+detail.id} product={detail.id} api={api}/>:
            <button onClick={()=>setPanel('login')}>Sign in for product support</button>}
        </div></article>}
      {(panel==='login'||signup)&&<form className="narrow" onSubmit={submit(async data=>{
        const credentials=Object.fromEntries(data)
        if (signup) await api(buyer+'/accounts','POST',credentials)
        await api(session,'POST',credentials)
        await restore()
        if (detail) setPanel('detail')
        else await browse()
      })}><h1>{signup?'Create account':'Sign in'}</h1>
        <label>Username<input name="handle" required autoComplete="username" pattern="[A-Za-z0-9_\-]{3,40}" title="3–40 letters, digits, underscores or hyphens"/></label>
        <label>Password<input name="password" type="password" required autoComplete={signup?'new-password':'current-password'} minLength={12} maxLength={128}/></label>
        <small>Use 12–128 characters.</small>
        <button className="solid">{signup?'Create account':'Sign in'}</button>
        <button type="button" onClick={()=>{setNotice('');setPanel(signup?'login':'register')}}>{signup?'Back to sign in':'Create an account'}</button>
      </form>}
      {panel==='cart' && <><h1>Your bag</h1>
        {!cart.items.length&&<p>Your bag is empty.</p>}
        {cart.items.map(l=><div className="line" key={l.sku}>
          <b>{l.title||l.sku} {l.label}</b>
          <span>{l.available<l.quantity?'Unavailable':usd(l.quantity*l.priceMinor)}</span>
          <nav><button aria-label="Decrease" disabled={l.quantity===1} onClick={()=>number(l.sku,l.quantity-1)}>−</button>
            {l.quantity}<button aria-label="Increase" disabled={l.quantity>=Math.min(99,l.available)} onClick={()=>number(l.sku,l.quantity+1)}>+</button>
            <button onClick={()=>number(l.sku,0)}>Remove</button></nav></div>)}
        {!!cart.items.length && <Checkout key={cart.version} version={cart.version} addresses={addresses}
          usd={usd} api={api} run={run} manage={()=>open('addresses')} done={showOrders}/>}
        <button onClick={()=>open('shop')}>Continue shopping</button></>}
      {panel==='orders' && <><h1>Your orders</h1>
        {!orders.length && <p>No orders yet.</p>}
        {orders.map(o=><div className="line" key={o.id}>
          <b>Order #{o.id}</b><span>{usd(o.totalMinor)}</span><span>{o.status}</span>
          {o.tracking && <span>Tracking {o.tracking}</span>}
          <OrderHelp key={o.status} id={o.id} api={api}/>
          {o.status==='PENDING' && <>
            <button className="solid" onClick={()=>act(o.id,'test-payment')}>Simulate payment</button>
            <button onClick={()=>act(o.id,'cancel')}>Cancel order</button></>}
          {o.status==='SHIPPED' && <button onClick={()=>act(o.id,'complete')}>Confirm receipt</button>}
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
    </main><footer><b>Field Supply</b><span>United States · USD</span></footer>
  </fieldset>
}
createRoot(document.getElementById('root')!).render(<Store/>)

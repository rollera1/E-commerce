const {adminClick}=require('./admin_controls.cjs')
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')
const mode = process.argv[2]
const remote = process.argv.includes('--remote')
if(remote) assert.equal(mode,'preview')
const base = remote?'http://127.0.0.1:18128':'http://127.0.0.1:18120'
const button = (page,name)=>page.getByRole('button',{name,exact:true}).click()
const fit = async page=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
const fill = async (page,values)=>{
  for(const [key,value] of Object.entries(values)) await page.locator('[name='+key+']').fill(value)
}

async function loginBuyer(page) {
  await button(page,'Sign in')
  await button(page,'Create an account')
  await fill(page,{handle:randomBytes(10).toString('hex'),password:randomBytes(16).toString('hex')})
  await button(page,'Create account')
  await page.getByRole('button',{name:'Account',exact:true}).waitFor()
}

// 独立商品、独立买家，覆盖跨商品预留和订单重放。
;(async()=>{
  assert.equal(mode,'test')
  const password=require('node:fs').readFileSync(0,'utf8').trim()
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  const admin=await browser.newPage()
  const buyer=await browser.newPage({viewport:{width:390,height:850}})
  buyer.setDefaultTimeout(60000)
  buyer.on('pageerror',e=>console.log(e.message))
  const products=[]
  const catalog=base+'/api/admin/products'
  const orders=base+'/api/buyer/orders'
  const post=async(page,url,data)=>{
    const res=await page.request.post(url,{headers:{Origin:base,'X-Shop-Request':'1'},data})
    assert.ok(res.ok(),url+' '+res.status())
    return res
  }
  async function checkStock(hand,reserved){
    for(const id of products){
      const v=(await (await admin.request.get(catalog+'/'+id)).json()).variants[0]
      assert.deepEqual([v.onHand,v.reserved,v.available],[hand,reserved,hand-reserved])
    }
  }
  try{
    assert.equal((await (await admin.request.get(base+'/api/health')).json()).mode,'test')
    await admin.goto(base)
    await fill(admin,{username:'admin',password})
    await adminClick(admin,'登录')
    await admin.locator('.topbar').waitFor()
    const image=await admin.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1])
    for(const price of ['9.50','12.25']){
      const sku=randomBytes(8).toString('hex').toUpperCase()
      const res=await post(admin,catalog,{sourceKey:sku,generationKey:'multi',baseVersion:0,currency:'USD',
        title:'Tray '+sku,description:'Desk tray',image,variants:[{sku,label:'Small',price,stock:3}]})
      const {id}=await res.json()
      await post(admin,catalog+'/'+id+'/approve',{version:1})
      await post(admin,catalog+'/'+id+'/publish',{version:1})
      products.push(id)
    }
    await buyer.goto(base+'/shop/index.html')
    await loginBuyer(buyer)
    assert.equal((await buyer.request.get(base+'/api/buyer/sessions/current')).status(),200)
    for(const action of ['cancel','test-payment']){
      let n=0
      for(const id of products){
        await buyer.goto(base+'/shop/products/'+id)
        await buyer.getByRole('button',{name:'Add to bag',exact:true}).click({timeout:18000}).catch(async e=>{
          console.log(id,await buyer.getByRole('button').allTextContents())
          throw e
        })
        await buyer.getByRole('button',{name:'Bag ('+(++n)+')',exact:true}).waitFor()
      }
      if(action==='cancel'){
        await button(buyer,'Add a shipping address')
        await fill(buyer,{recipient:'Test Buyer',street:'1 Sample Street',city:'Demo',state:'MA',zip:'01234'})
        await button(buyer,'Save address')
        await buyer.getByText('Address saved.').waitFor()
      }
      await button(buyer,'Bag (2)')
      if(action==='cancel'){
        const url=catalog+'/'+products[1]
        const set=async onHand=>{
          const [v]=(await (await admin.request.get(url)).json()).variants
          assert.equal((await admin.request.put(url+'/stock/'+v.sku,{headers:{Origin:base,'X-Shop-Request':'1'},
            data:{stockVersion:v.stockVersion,onHand}})).status(),200)
        }
        await set(0)
        await button(buyer,'Bag (2)')
        await buyer.getByText(/Out of stock. Remove this item/).waitFor()
        assert.equal(await buyer.getByText('Review order').count(),0)
        await fit(buyer)
        if(process.argv.includes('--capture'))await buyer.screenshot({path:'.runtime/cart-stock.png'})
        await set(3)
        await button(buyer,'Refresh availability')
        await buyer.locator('.bagTotal').getByText('$21.75').waitFor()
        console.log('stock warning and refresh PASS')
      }
      await button(buyer,'Review order')
      await buyer.getByText('Place test order').waitFor()
      await fit(buyer)
      const wait=buyer.waitForResponse(r=>r.url()===orders&&r.request().method()==='POST')
      await button(buyer,'Place test order')
      const created=await wait
      const order=await created.json()
      assert.equal(order.totalMinor,2675)
      assert.equal(order.items.length,2)
      const duplicate=await (await post(buyer,orders,created.request().postDataJSON())).json()
      assert.equal(duplicate.id,order.id)
      await checkStock(3,1)
      await button(buyer,action==='cancel'?'Cancel order':'Simulate payment')
      const status=action==='cancel'?'CANCELLED':'PAID'
      await buyer.getByText(status,{exact:true}).waitFor()
      const replay=await (await post(buyer,orders+'/'+order.id+'/test-payment',{})).json()
      assert.equal(replay.status,status)
      await checkStock(action==='cancel'?3:2,0)
      const merchant=await (await admin.request.get(base+'/api/admin/orders/'+order.id)).json()
      assert.equal(merchant.status,status)
      assert.deepEqual(merchant.items,order.items)
      console.log(order.id,status,'two items, replay and stock PASS')
    }
  }finally{
    try{for(const id of products)await post(admin,catalog+'/'+id+'/withdraw',{version:1})}
    finally{await browser.close()}
  }
})().catch(e=>{console.error(e.message);process.exitCode=1})

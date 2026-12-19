const {adminClick}=require('./admin_controls.cjs')
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')
const base = 'http://127.0.0.1:18120'
const mode = process.argv[2]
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
  await page.getByRole('button',{name:'Account'}).waitFor()
}

const orderOwners=[]
async function check(browser,width,password) {
  const viewport={width,height:850}
  const admin=await browser.newPage({viewport})
  const buyer=await browser.newPage({viewport})
  for(const page of [admin,buyer]) page.setDefaultTimeout(60000)
  const errors=[]
  for(const page of [admin,buyer]) page.on('pageerror',e=>errors.push(e.message))
  const health=await admin.request.get(base+'/api/health')
  assert.equal((await health.json()).mode,mode)
  const protectedUrl=base+'/api/admin/products'
  assert.equal((await admin.request.get(protectedUrl)).status(),401)
  await admin.goto(base)
  await buyer.goto(base+'/shop/index.html')
  await fill(admin,{password})
  await adminClick(admin,'登录')
  await admin.getByRole('heading',{name:'商品',exact:true}).waitFor()
  await adminClick(admin,'＋ 新建商品')
  assert.equal((await admin.request.get(protectedUrl)).status(),200)
  await fit(admin)
  await fit(buyer)
  if(mode==='preview') {
    const headers={'Origin':base,'X-Shop-Request':'1'}
    assert.equal((await buyer.request.post(base+'/api/buyer/orders/1/test-payment',{headers})).status(),403)
    assert.equal((await admin.request.post(base+'/api/admin/orders/1/shipments',{headers})).status(),403)
    await buyer.getByText('No products available right now.').waitFor()
  } else {
    assert.equal(mode,'test')
    const suffix=randomBytes(6).toString('hex').toUpperCase()
    const title='Arc Desk Lamp '+suffix
    await fill(admin,{title,description:'USB desk lamp with curved shade.',sku0:'ARC-'+suffix,
      label0:'Forest green',price0:'12.25',stock0:'3'})
    const png=await admin.evaluate(()=>{
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=400
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='#f0ecdf'
      ctx.fillRect(0,0,400,400)
      ctx.strokeStyle=ctx.fillStyle='#16554c'
      ctx.lineWidth=14
      ctx.beginPath();ctx.moveTo(140,325);ctx.lineTo(140,145)
      ctx.quadraticCurveTo(140,35,250,115);ctx.stroke()
      ctx.fillRect(70,320,140,16)
      ctx.beginPath();ctx.arc(250,175,76,Math.PI,2*Math.PI);ctx.fill()
      ctx.fillStyle='#ebae53';ctx.beginPath();ctx.arc(250,175,25,0,Math.PI);ctx.fill()
      return canvas.toDataURL().split(',')[1]
    })
    await admin.locator('[name=image]').setInputFiles({name:'lamp.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
    await adminClick(admin,'保存草稿')
    await adminClick(admin,'审核通过')
    await adminClick(admin,'确认发布')
    await admin.getByText('下架在售版本 1').waitFor()
    console.log(width,suffix,'published')
    await fit(admin)
    await loginBuyer(buyer)
    await fill(buyer,{q:suffix})
    await button(buyer,'Search')
    await buyer.locator('.tile').filter({hasText:title}).click()
    await buyer.getByText('$12.25',{exact:true}).waitFor()
    await buyer.getByText('Forest green',{exact:true}).waitFor()
    await fit(buyer)
    await button(buyer,'Add to bag')
    await button(buyer,'Add a shipping address')
    await fill(buyer,{recipient:'Test Buyer',street:'1 Sample Street',city:'Demo',state:'MA',zip:'01234'})
    await button(buyer,'Save address')
    await buyer.getByText('Address saved.').waitFor()
    await button(buyer,'Bag (1)')
    await button(buyer,'Review order')
    await buyer.getByText('Place test order').waitFor()
    assert.equal(await buyer.locator('.line').filter({hasText:'Total (USD)'}).textContent(),'Total (USD)$17.25')
    await button(buyer,'Place test order')
    await button(buyer,'Simulate payment')
    await buyer.getByText('PAID',{exact:true}).waitFor()
    const id=(await buyer.locator('.line b').innerText()).split('#')[1]
    assert.match(id,/^\d+$/)
    const other=await browser.newPage({viewport})
    await other.goto(base+'/shop/index.html')
    await loginBuyer(other)
    await button(other,'Orders')
    await other.getByText('No orders yet.').waitFor()
    assert.equal((await other.request.get(base+'/api/buyer/orders/'+id)).status(),404)
    assert.equal((await other.request.get(base+'/api/buyer/support/orders/'+id)).status(),404)
    await button(other,'Account')
    await button(other,'Sign out')
    await other.close()
    await adminClick(admin,'订单管理')
    const row=admin.locator('.stock').filter({has:admin.getByText('订单 #'+id,{exact:true})})
    await row.getByText('模拟发货').click()
    await row.getByText('已发货',{exact:true}).waitFor()
    await fit(admin)
    await buyer.reload()
    await button(buyer,'Orders')
    await buyer.getByText('Tracking DEMO-'+id,{exact:true}).waitFor()
    await button(buyer,'Where is my order?')
    await buyer.getByText('Order #'+id+' is shipped. Tracking number: DEMO-'+id+'.',{exact:true}).waitFor()
    const summary=await (await buyer.request.get(base+'/api/buyer/support/orders/'+id)).json()
    assert.deepEqual(Object.keys(summary).sort(),['id','status','tracking'])
    const me=buyer.context()
    const help=base+'/api/buyer/support/orders/'
    for(const previous of orderOwners) {
      assert.equal((await previous.context.request.get(help+previous.id)).status(),200)
      assert.equal((await previous.context.request.get(help+id)).status(),404)
      assert.equal((await me.request.get(help+previous.id)).status(),404)
    }
    orderOwners.push({context:me,id,buyer,errors})
    await button(buyer,'Confirm receipt')
    await buyer.getByText('COMPLETED',{exact:true}).waitFor()
    await fit(buyer)
    await adminClick(admin,'商品管理')
    await admin.getByLabel('搜索商品',{exact:true}).fill(suffix)
    await adminClick(admin,'搜索')
    await admin.locator('button.product[title="'+title+'"]').click()
    await adminClick(admin,'刷新')
    await admin.getByText('可售 2',{exact:true}).waitFor()
    assert.equal(await admin.locator('[name=onHand]').inputValue(),'2')
    await adminClick(admin,'下架在售版本 1')
    await admin.locator('strong').filter({hasText:'已下架'}).waitFor()
    await button(buyer,'Shop')
    await fill(buyer,{q:suffix})
    await button(buyer,'Search')
    await buyer.getByText('No matches. Try another search.').waitFor()
    await button(buyer,'Account')
  }
  await adminClick(admin,'退出登录')
  await admin.getByText('商家登录').waitFor()
  assert.equal((await admin.request.get(protectedUrl)).status(),401)
  assert.deepEqual(errors,[])
  if(mode==='preview') await buyer.close()
  await admin.close()
  console.log(mode,width,'PASS')
}

;(async()=>{
  const password=require('node:fs').readFileSync(0,'utf8').trim()
  assert.ok(password)
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try {
    for(const width of [1366,390]) await check(browser,width,password)
    for(const {buyer,errors} of orderOwners) {
      await button(buyer,'Sign out')
      await buyer.getByRole('heading',{name:'Sign in'}).waitFor()
      assert.deepEqual(errors,[])
      await buyer.close()
    }
  }
  finally {await browser.close()}
})().catch(e=>{console.error(e.stack);process.exitCode=1})

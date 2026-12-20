const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const base='http://127.0.0.1:18120'
const headers={Origin:base,'X-Shop-Request':'1'}
;(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try{
    const password=require('node:fs').readFileSync(0,'utf8').trim()
    const buyer=await browser.newPage()
    assert.equal((await (await buyer.request.get(base+'/api/health')).json()).mode,'test')
    for(const width of [1366,390]){
      const page=await browser.newPage({viewport:{width,height:900}})
      await page.goto(base)
      await page.locator('[name=username]').fill('admin')
      await page.locator('[name=password]').fill(password)
      await page.getByRole('button',{name:'登录'}).click()
      await page.locator('button.product').first().waitFor()
      const title=process.argv[2]
      assert.ok(title)
      await page.getByLabel('搜索商品',{exact:true}).fill(title)
      await page.getByRole('button',{name:'搜索',exact:true}).click()
      await page.locator('button.product').filter({hasText:title}).first().click()
      await page.getByText(/上次同步/).waitFor()
      assert.equal(await page.locator('[name=onHand]').count(),0)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      const list=await (await page.request.get(base+'/api/admin/products?q='+encodeURIComponent(title))).json()
      const item=list.items.find(i=>i.title===title)
      const url=base+'/api/admin/products/'+item.id
      const [v]=(await (await page.request.get(url)).json()).variants
      assert.ok(v.syncedAt&&!v.syncError)
      const binding=url+'/cj/'+v.sku
      const data={origin:v.origin,supply:v.supply}
      assert.equal((await buyer.request.put(binding,{headers,data})).status(),401)
      assert.equal((await page.request.put(binding,{headers,data})).status(),200)
      assert.equal((await page.request.put(binding,{headers,data:{...data,origin:'XX'}})).status(),400)
      assert.equal((await page.request.put(binding,{headers,data:{...data,origin:v.origin==='US'?'CN':'US'}})).status(),409)
      assert.equal((await page.request.put(url+'/stock/'+v.sku,{headers,data:{stockVersion:v.stockVersion,onHand:v.onHand}})).status(),409)
      const [publicRow]=(await (await buyer.request.get(base+'/api/store/products/'+item.id)).json()).variants
      for(const key of ['factoryQty','warehouseQty','syncError','origin','supply','syncedAt'])assert.ok(!(key in publicRow))
      assert.equal(publicRow.available,v.available)
      await buyer.goto(base+'/shop/products/'+item.id)
      await buyer.getByRole('button',{name:v.available?'Sign in to add':'Sold out'}).waitFor()
      await page.getByRole('button',{name:'退出登录'}).click()
      await page.getByText('商家登录').waitFor()
      await page.close()
      console.log(width,'PASS')
    }
  } finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})

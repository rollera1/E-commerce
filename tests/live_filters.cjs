const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const base='http://127.0.0.1:18120'
;(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try{
    for(const width of [1440,390]){
      const page=await browser.newPage({viewport:{width,height:930}})
      page.setDefaultTimeout(60000)
      const click=name=>page.getByRole('button',{name,exact:true}).click()
      const loaded=()=>page.locator('fieldset:not([disabled])').first().waitFor()
      const api=base+'/api/store/products'
      assert.equal((await page.request.get(api+'?category=invalid')).status(),400)
      assert.equal((await page.request.get(api+'?sort=invalid')).status(),400)
      await page.goto(base+'/shop/index.html?category=cable')
      await loaded()
      await page.getByLabel('In stock only').check()
      await loaded()
      await page.getByLabel('Sort products').selectOption('low')
      await loaded()
      const list=await (await page.request.get(api+'?category=cable&available=true&sort=low')).json()
      assert.ok(list.length>0&&list.every((p,i)=>p.category==='cable'&&p.available>0&&(!i||p.priceMinor>=list[i-1].priceMinor)))
      assert.deepEqual(await page.locator('.tile b').allInnerTexts(),list.map(p=>p.title))
      await click('Shipping & returns')
      await page.getByRole('heading',{name:'Shipping & returns'}).waitFor()
      await click('Close')
      await page.reload()
      await loaded()
      assert.equal(await page.getByLabel('Sort products').inputValue(),'low')
      for(const p of list){
        const item=await (await page.request.get(api+'/'+p.id)).json()
        if(!item.photos.length)continue
        await page.locator('.tile').filter({hasText:item.title}).click()
        await click('View photo 2')
        await page.locator('.gallery>img').evaluate(i=>i.decode())
        assert.ok((await page.locator('.gallery>img').getAttribute('src')).endsWith('slot=1'))
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
        if(process.argv.includes('--capture'))await page.screenshot({path:'.runtime/gallery-'+width+'.png'})
        await click('View photo 1')
        break
      }
      assert.equal(await page.locator('.gallery').count(),1)
      await page.route('**/api/store/products?*',r=>r.fulfill({json:[]}))
      await page.goto(base+'/shop/index.html')
      await page.getByText('No products available right now.').waitFor()
      assert.equal(await page.locator('.hero').count(),0)
      await page.close()
      console.log(width,'PASS')
    }
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})

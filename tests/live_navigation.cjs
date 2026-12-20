const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {adminClick}=require('./admin_controls.cjs')
const base='http://127.0.0.1:18120'
;(async()=>{
  const pass=require('node:fs').readFileSync(0,'utf8').trim()
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  const issues=[]
  try {
    for(const width of [1366,390]){
      const page=await browser.newPage({viewport:{width,height:900}})
      page.setDefaultTimeout(60000)
      assert.equal((await (await page.request.get(base+'/api/health')).json()).mode,'test')
      const check=(ok,name)=>{console.log(width,name,ok?'PASS':'FAIL');if(!ok)issues.push(name)}
      const shop=base+'/shop/index.html'
      await page.goto(shop+'?category=cable&sort=low&available=true')
      await page.locator('.tile').first().waitFor()
      const url=page.url()
      await page.locator('.tile').first().click()
      await page.locator('.crumb').click()
      await page.locator('.tile').first().waitFor()
      check(page.url()===url,'return to filtered collection')
      const gone=await page.goto(base+'/shop/products/9223372036854775807')
      assert.equal(gone.status(),404)
      const back=page.getByRole('link',{name:'Back to shop'})
      await back.waitFor()
      check(await back.getAttribute('href')==='/shop/index.html','withdrawn product recovery')
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      if(process.argv.includes('--capture'))await page.screenshot({path:'.runtime/unavailable-'+width+'.png'})
      await back.click()
      await page.locator('.tile').first().waitFor()
      await page.goto(base)
      await page.locator('[name=username]').fill('admin')
      await page.locator('[name=password]').fill(pass)
      const click=name=>adminClick(page,name)
      await click('登录')
      await page.locator('button.product').first().click()
      await page.locator('.displaySettings').waitFor()
      await click('经营概览')
      await page.locator('.stats').waitFor()
      await click('商品管理')
      check(await page.locator('.sheet').isVisible(),'catalog navigation')
      await click('退出登录')
      await page.close()
    }
    assert.deepEqual(issues,[])
  }finally{await browser.close()}
})().catch(e=>{console.error(e.stack);process.exitCode=1})

const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const base='http://127.0.0.1:18120'
;(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try{
    for(const width of [1440,390]){
      const page=await browser.newPage({viewport:{width,height:900}})
      const errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      const snap=async name=>{
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name)
        if(process.argv.includes('--capture'))await page.screenshot({path:'.runtime/'+name+'-'+width+'.png'})
      }
      const list=await (await page.request.get(base+'/api/store/products?q=&page=0')).json()
      assert.ok(list.length)
      await page.goto(base+'/shop/index.html')
      await page.locator('.tile').first().waitFor()
      await page.locator('.tile img').first().evaluate(i=>i.decode())
      await snap('home')
      const click=name=>page.getByRole('button',{name,exact:true}).click()
      await click('冷色光')
      assert.equal(await page.getByRole('button',{name:'冷色光'}).getAttribute('aria-pressed'),'true')
      await click('选购指南')
      await click('关闭指南')
      await page.locator('.hero a').click()
      await click('台灯')
      await page.getByRole('heading',{name:'台灯'}).waitFor()
      await page.locator('.tile').first().waitFor()
      await click('清除筛选')
      await page.locator('.hero').waitFor()
      await page.locator('[name=q]').fill('no-item-'+Date.now())
      await page.getByRole('button',{name:'搜索',exact:true}).click()
      await page.getByText('没有匹配的商品，请换个关键词试试。').waitFor()
      await snap('empty')
      await page.getByRole('button',{name:'清除筛选'}).click()
      await page.locator('.tile').first().click()
      await page.getByRole('heading',{name:list[0].title,exact:true}).waitFor()
      await page.locator('.gallery>img').evaluate(i=>i.decode())
      await snap('detail')
      await page.getByRole('button',{name:'登录后加购'}).first().click()
      await page.locator('input[name=handle]').waitFor()
      await snap('login')
      assert.deepEqual(errors,[])
      console.log(width,'PASS')
      await page.close()
    }
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})

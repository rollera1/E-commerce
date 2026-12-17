const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {randomBytes}=require('node:crypto')
const base='http://127.0.0.1:18120'
const catalog=base+'/api/admin/products'
const headers={Origin:base,'X-Shop-Request':'1'}
;(async()=>{
  const password=require('node:fs').readFileSync(0,'utf8').trim()
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try {
    const page=await browser.newPage({viewport:{width:390,height:850}})
    const buyer=await browser.newPage()
    const click=name=>page.getByRole('button',{name,exact:true}).click()
    const wait=text=>page.getByText(text,{exact:true}).waitFor()
    assert.equal((await (await page.request.get(base+'/api/health')).json()).mode,'test')
    await page.goto(base)
    await page.locator('[name=password]').fill(password)
    await click('登录')
    await wait('商品管理')
    const key=randomBytes(8).toString('hex').toUpperCase()
    const note='USB power only.'
    let route
    for(const version of [1,2]) {
      const title='Lamp '+key+' v'+version
      const draft={sourceKey:key,generationKey:key+version,baseVersion:version-1,currency:'USD',
        title,description:'Desk lamp model '+version,
        image:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        variants:[{sku:key,label:'White',price:'9.95',stock:3}]}
      const response=await page.request.post(catalog,{headers,data:draft})
      assert.equal(response.status(),200)
      const id=(await response.json()).id
      route=catalog+'/'+id+'/knowledge'
      assert.equal((await buyer.request.get(route)).status(),401)
      await click('刷新')
      await page.locator('aside button').filter({hasText:title}).click()
      await click('审核通过')
      await click('确认发布')
      await wait('下架在售版本 '+version)
      await click('同步并查看知识')
      await wait('已同步版本 '+version+' · '+title)
      if(version===1) {
        await page.locator('[name=note]').fill(note)
        await click('保存人工说明')
        await wait('人工说明已保存')
        assert.equal((await page.request.put(route,{headers,data:{note:'obsolete',revision:0}})).status(),409)
      }
      assert.equal(await page.locator('[name=note]').inputValue(),note)
      assert.equal((await (await buyer.request.get(base+'/api/store/products/'+id)).json()).title,title)
      console.log('version',version,'PASS')
    }
    await click('下架在售版本 2')
    await page.locator('strong').filter({hasText:'已下架'}).waitFor()
    const hidden=await (await page.request.get(route)).json()
    assert.equal(hidden.status,'OFFLINE')
    assert.ok(!hidden.title)
    await click('同步并查看知识')
    await wait('商品未在售，客服不可引用')
    assert.equal(await page.locator('[name=note]').inputValue(),note)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await click('退出登录')
    console.log('offline PASS')
  } finally {await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})

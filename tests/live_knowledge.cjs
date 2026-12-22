const {adminClick}=require('./admin_controls.cjs')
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
    const click=name=>adminClick(page,name)
    const wait=text=>page.getByText(text,{exact:true}).waitFor()
    assert.equal((await (await page.request.get(base+'/api/health')).json()).mode,'test')
    await page.goto(base)
    await page.locator('[name=username]').fill('admin')
    await page.locator('[name=password]').fill(password)
    await click('登录')
    await page.getByRole('heading',{name:'商品',exact:true}).waitFor()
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
      if(version===2) await click('返回商品')
      await click('全部')
      await page.locator('button.product[title="'+title+'"]').click()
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
    const productId=route.split('/').at(-2)
    const support=base+'/api/buyer/support/'+productId
    const productUrl=base+'/shop/products/'+productId
    assert.equal((await buyer.request.get(support)).status(),401)
    async function login(tab) {
      await tab.goto(productUrl)
      const press=name=>tab.getByRole('button',{name,exact:true}).click()
      await press('Sign in for product support')
      await press('Create an account')
      await tab.locator('[name=handle]').fill(randomBytes(8).toString('hex'))
      await tab.locator('[name=password]').fill(randomBytes(12).toString('hex'))
      await press('Create account')
      await press('Ask about this item')
      await tab.getByLabel('Your question').waitFor()
    }
    await login(buyer)
    async function ask(text) {
      await buyer.getByLabel('Your question').pressSequentially(text,{delay:35})
      const pending=buyer.waitForResponse(r=>r.url()===support&&r.request().method()==='POST')
      await buyer.getByRole('button',{name:'Send',exact:true}).click()
      const response=await pending
      assert.equal(response.status(),200)
      return response.request().postDataJSON()
    }
    const first=await ask('What power does this have?')
    await buyer.getByText(/Source: Merchant note/).waitFor()
    const replay=await buyer.request.post(support,{headers,data:first})
    assert.equal((await replay.json()).messages.length,2)
    assert.equal((await buyer.request.post(support,{headers,data:{...first,text:'Changed'}})).status(),409)
    await ask('Can you tell me more about it?')
    await buyer.getByText(/Source: Product description/).waitFor()
    await buyer.reload()
    await buyer.getByRole('button',{name:'Ask about this item'}).click()
    await buyer.getByText(/Source: Merchant note/).waitFor()
    const other=await browser.newPage()
    await login(other)
    assert.equal((await (await other.request.get(support)).json()).messages.length,0)
    await other.getByLabel('Your question').fill('What power does it have?')
    await other.getByRole('button',{name:'Send',exact:true}).click()
    await other.getByText(/Source: Merchant note/).waitFor()
    await ask('Is it waterproof?')
    await buyer.getByText(/Refresh to check/).waitFor()
    const waiting=await (await buyer.request.get(support)).json()
    assert.equal(waiting.state,'WAITING')
    assert.match(waiting.messages.at(-1).body,/can't verify/)
    assert.ok(!waiting.messages.at(-1).evidence)
    console.log('support PASS')
    const admin=base+'/api/admin/support/'+waiting.id
    assert.equal((await buyer.request.get(admin)).status(),401)
    const message='We do not have a waterproof rating for this item.'
    const sample={id:require('node:crypto').randomUUID(),text:message}
    assert.equal((await page.request.post(admin+'/reply',{headers,data:sample})).status(),409)
    await click('客服会话')
    await page.locator('[data-thread="'+waiting.id+'"]').click()
    await page.getByText(/Is it waterproof/).waitFor()
    await click('接管会话')
    await page.getByLabel('英文回复').fill(message)
    await buyer.context().setOffline(true)
    const sent=page.waitForResponse(admin+'/reply')
    await click('发送回复')
    const posted=await sent
    assert.equal(posted.status(),200)
    const duplicate=await page.request.post(admin+'/reply',{headers,data:posted.request().postDataJSON()})
    assert.equal((await duplicate.json()).messages.filter(m=>m.sender==='MERCHANT').length,1)
    await buyer.getByText('Reconnecting…').waitFor()
    await buyer.context().setOffline(false)
    await buyer.getByText(/We do not have a waterproof rating/).waitFor()
    await ask('Thanks!')
    const after=await (await buyer.request.get(support)).json()
    assert.equal(after.state,'HUMAN')
    assert.equal(after.messages.at(-1).sender,'BUYER')
    await click('刷新会话')
    await page.locator('section').getByText(/Thanks!/).waitFor()
    await click('返回管理')
    console.log('merchant reply and reconnect PASS')
    await click('下架在售版本 2')
    await page.locator('strong').filter({hasText:'已下架'}).waitFor()
    const hidden=await (await page.request.get(route)).json()
    assert.equal(hidden.status,'OFFLINE')
    assert.ok(!hidden.title)
    await click('同步并查看知识')
    await wait('商品未在售，客服不可引用')
    assert.equal(await page.locator('[name=note]').inputValue(),note)
    await other.getByLabel('Your question').fill('What power does it have?')
    await other.getByRole('button',{name:'Send',exact:true}).click()
    await other.getByText(/Refresh to check/).waitFor()
    const stale=await (await other.request.get(support)).json()
    assert.equal(stale.state,'WAITING')
    assert.match(stale.messages.at(-1).body,/can't verify/)
    assert.ok(!stale.messages.at(-1).evidence)
    await click('客服会话')
    await page.locator('[data-thread="'+stale.id+'"]').click()
    await click('接管会话')
    const reply='This item is no longer available.'
    await page.getByLabel('英文回复').fill(reply)
    await click('发送回复')
    await other.getByText(new RegExp(reply)).waitFor()
    await click('返回管理')
    console.log('offline version handoff PASS')
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await click('退出登录')
    console.log('offline PASS')
  } finally {await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})

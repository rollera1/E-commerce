const {adminClick}=require('./admin_controls.cjs')
// 仅显式运行，真实 CJ 检索会消耗点数。
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = 'http://127.0.0.1:18120'
;(async()=>{
  assert.equal(process.argv[2],'test')
  assert.ok(['--draft','--invalid','--search','--review','--revise','--history','--publish','--publish-journey','--withdraw','--inspect','--journey','--replay'].includes(process.argv[3]),'请明确指定联调场景')
  const password=require('node:fs').readFileSync(0,'utf8').trim()
  assert.ok(password)
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try {
    const query=process.argv[3]==='--review'&&process.argv[4]
    const replay=process.argv[3]==='--replay'
    const page=await browser.newPage({viewport:{width:replay||process.argv[3]==='--publish-journey'?1366:390,height:850}})
    page.setDefaultTimeout(60000)
    assert.equal((await (await page.request.get(base+'/api/health')).json()).mode,'test')
    const endpoint=base+'/api/admin/copy/search'
    const denied=await page.request.post(endpoint,{headers:{Origin:base,'X-Shop-Request':'1'},
      data:{keyword:'desk lamp',maxUsd:25}})
    assert.equal(denied.status(),401)
    await page.goto(base)
    await page.locator('[name=username]').fill('admin')
    await page.locator('[name=password]').fill(password)
    await page.getByRole('button',{name:'登录'}).click()
    await adminClick(page,'选品与文案')
    const api=base+'/api/admin/copy'
    async function createDraft(revision) {
      const click=name=>adminClick(page,name)
      console.log('editing reviewed copy')
      const realPhoto=process.argv[6]==='--cj-photo'
      const image=await page.evaluate(label=>{
        const c=document.createElement('canvas')
        c.width=c.height=480
        const g=c.getContext('2d')
        g.fillStyle='#334652';g.fillRect(0,0,480,480)
        g.fillStyle='#fff';g.font='22px sans-serif';g.textAlign='center'
        g.fillText(label,240,240,440)
        g.fillText('Test store · Sample image',240,442)
        return c.toDataURL().split(',')[1]
      },revision.report.result.snapshot.variants[0].name)
      if(!realPhoto)await page.locator('[name=image]').setInputFiles({name:'illustration.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')})
      const variant=revision.report.result.snapshot.variants[0]
      await page.locator('[name=variantId]').selectOption(variant.vid)
      assert.equal(await page.locator('[name=label]').inputValue(),variant.name)
      if(realPhoto){
        const url=api+'/'+revision.id+'/photo/'
        const denied=await page.request.post(url+'unknown',{headers:{Origin:base,'X-Shop-Request':'1'},data:{}})
        assert.equal(denied.status(),400)
        const wait=page.waitForResponse(url+variant.vid)
        await click('导入 CJ 图片（消耗点数）')
        const photo=await (await wait).json()
        assert.ok(photo.result?.image,photo.error)
        const thumb=page.getByAltText('CJ 主图预览')
        await thumb.waitFor()
        await thumb.evaluate(img=>img.decode())
        assert.equal(await page.locator('[name=sku]').inputValue(),'CJ-'+variant.vid)
        const other=revision.report.result.snapshot.variants[1]
        if(other){
          await page.locator('[name=variantId]').selectOption(other.vid)
          assert.equal(await thumb.count(),0)
          await page.locator('[name=variantId]').selectOption(variant.vid)
          await thumb.waitFor()
        }
        console.log('photo PASS',photo.result.specific?'variant':'generic')
      }
      for(const [key,value] of Object.entries({sku:'TEST-'+revision.id.slice(0,8).toUpperCase()+'-'+variant.vid,price:'29.95',stock:String(Math.min(2,variant.warehouse))}))
        if(key!=='sku'||!realPhoto)await page.locator('[name='+key+']').fill(value)
      console.log('draft fields filled')
      const saved=page.waitForResponse(api+'/'+revision.id+'/draft')
      await click('创建待审草稿')
      const response=await saved
      assert.equal(response.status(),200)
      const draft=await response.json()
      assert.ok(draft.id)
      await page.getByRole('button',{name:'审核通过'}).waitFor()
      assert.equal((await page.request.get(base+'/api/store/products/'+draft.id)).status(),404)
      console.log('draft PASS',draft.id)
      return draft
    }
    if(process.argv[3]==='--draft') {
      const key=process.argv[4]
      assert.match(key,/^[a-f0-9-]{36}$/)
      const revision=await (await page.request.get(api+'/'+key)).json()
      assert.ok(revision.live&&revision.parent&&revision.selectionId&&revision.state==='APPROVED')
      assert.equal(revision.baseVersion,Number(process.argv[5]))
      await page.locator('[data-task="'+key+'"]').click()
      await createDraft(revision)
      await adminClick(page,'退出登录')
      return
    }
    if(['--publish','--publish-journey','--withdraw','--inspect','--journey','--replay'].includes(process.argv[3])) {
      const id=Number(process.argv[4])
      assert.ok(Number.isSafeInteger(id)&&id>0)
      const product=await (await page.request.get(base+'/api/admin/products/'+id)).json()
      const jobs=await (await page.request.get(api)).json()
      const candidates=jobs.filter(j=>j.state==='APPROVED'&&j.live&&j.parent&&j.title===product.title)
      const job=candidates.find(j=>product.variants.some(v=>v.sku.startsWith('TEST-'+j.id.slice(0,8).toUpperCase()+'-')))
        ||(candidates.length===1?candidates[0]:undefined)
      assert.ok(job,'未能唯一匹配审核任务')
      const approved=await (await page.request.get(api+'/'+job.id)).json()
      if(process.argv[3]==='--journey'){
        const bad=await page.request.post(api,{headers:{Origin:base,'X-Shop-Request':'1'},
          data:{id:require('node:crypto').randomUUID(),parent:approved.parent,pid:approved.pid,live:false}})
        assert.equal(bad.status(),409)
        assert.equal(approved.linked.productId,id)
        assert.equal(approved.linked.version,product.version)
        const parent=await (await page.request.get(api+'/'+approved.parent)).json()
        assert.equal(parent.state,'REJECTED')
        assert.equal(parent.selectionId,approved.selectionId)
        assert.equal(parent.report.result.sha256,approved.report.result.sha256)
      }
      const copy=approved.report.result.content
      assert.equal(product.title,copy.title)
      const link=base+'/shop/products/'+id
      const image=base+'/api/store/products/'+id+'/image'
      const hidden=async()=>{
        for(const url of [link,image]) assert.equal((await page.request.get(url)).status(),404)
      }
      const click=name=>adminClick(page,name)
      if(replay){
        assert.ok(approved.selectionId)
        assert.equal(product.state,'RETIRED')
        assert.ok(product.variants.some(v=>v.available>0))
        await page.locator('[data-task="'+job.id+'"]').click()
        await page.locator('details summary').click()
        await click('查看选品步骤')
        await page.getByText(/选品 · 已保存/).waitFor()
        await click('查看文案步骤')
        await page.getByText(/生成文案 · 已保存/).waitFor()
        console.log('saved selection and copy PASS')
      }
      await click('返回商品')
      await page.getByLabel('搜索商品',{exact:true}).fill(product.title.slice(0,70))
      await click('搜索')
      await page.locator('button.product').filter({hasText:product.title}).click()
      if(replay){
        await hidden()
        const post=async (action,version)=>page.request.post(base+'/api/admin/products/'+id+'/'+action,
          {headers:{Origin:base,'X-Shop-Request':'1'},data:{version}})
        assert.equal((await post('publish',product.version)).status(),409)
        assert.equal((await post('reapprove',product.version-1)).status(),409)
        await click('重新审核通过')
        await page.getByRole('button',{name:'确认发布'}).waitFor()
        await hidden()
        await click('确认发布')
      }
      if(['--publish','--publish-journey'].includes(process.argv[3])) {
        assert.equal(product.state,'DRAFT')
        await hidden()
        await click('审核通过')
        await click('确认发布')
      }
      console.log('product version',product.version)
      const withdraw='下架在售版本 '+product.version
      await page.getByText(withdraw,{exact:true}).waitFor()
      const buyer=await browser.newPage({viewport:{width:390,height:850}})
      await buyer.goto(base+'/shop/index.html')
      await buyer.locator('[name=q]').fill(product.title.slice(0,70))
      await buyer.getByRole('button',{name:'Search',exact:true}).click()
      await buyer.locator('a.tile[href="/shop/products/'+id+'"]').click()
      await buyer.waitForURL(link)
      const response=await buyer.reload()
      assert.equal(response.status(),200)
      assert.equal(await buyer.title(),copy.seoTitle)
      assert.equal(await buyer.locator('meta[name=description]').getAttribute('content'),copy.metaDescription)
      assert.equal(await buyer.locator('link[rel=canonical]').getAttribute('href'),'/shop/products/'+id)
      await buyer.getByRole('heading',{name:product.title}).waitFor()
      assert.ok(await buyer.locator('.gallery>img').evaluate(async i=>{await i.decode();return i.naturalWidth>0}))
      assert.equal((await (await buyer.request.get(image)).body()).toString('base64'),product.image)
      if(replay||['--publish-journey','--journey'].includes(process.argv[3])) {
        await click('同步并查看知识')
        await page.getByText('已同步版本 '+product.version+' · '+product.title,{exact:true}).waitFor()
        const buy=name=>buyer.getByRole('button',{name,exact:true}).click()
        const fill=async values=>{
          for(const [key,value] of Object.entries(values)) await buyer.locator('[name='+key+']').fill(value)
        }
        const random=()=>require('node:crypto').randomBytes(12).toString('hex')
        await buy('Sign in for product support')
        await buy('Create an account')
        await fill({handle:random(),password:random()})
        await buy('Create account')
        await buyer.waitForURL(/#support$/)
        await buyer.getByLabel('Your question').fill('More details')
        await buy('Send')
        await buyer.getByText(/Source: Product description/).waitFor()
        const thread=await (await buyer.request.get(base+'/api/buyer/support/'+id)).json()
        await click('客服会话')
        await page.locator('[data-thread="'+thread.id+'"]').click()
        await page.locator('details summary').click()
        await page.getByText('选品 '+approved.selectionId,{exact:true}).waitFor()
        await page.getByText(new RegExp(approved.id)).waitFor()
        await click('返回管理')
        console.log('three agent links PASS')
        await buy('Add to bag')
        await buy('Add a shipping address')
        await fill({recipient:'Test Buyer',street:'1 Sample Street',city:'Demo',state:'MA',zip:'01234'})
        await buy('Save address')
        await buyer.getByText('Address saved.').waitFor()
        await buy('Bag (1)')
        await buy('Review order')
        await buy('Place test order')
        await buy('Simulate payment')
        await buyer.getByText('PAID',{exact:true}).waitFor()
        const order=(await buyer.locator('.line b').innerText()).split('#')[1]
        await click('订单管理')
        const row=page.locator('.stock').filter({has:page.getByText('订单 #'+order,{exact:true})})
        await row.getByText('核对并发货').click()
        await row.locator('.receipt').getByText(product.title,{exact:true}).waitFor()
        const merchant=await (await page.request.get(base+'/api/admin/orders/'+order)).json()
        const placed=await (await buyer.request.get(base+'/api/buyer/orders/'+order)).json()
        assert.deepEqual(merchant.items,placed.items)
        assert.equal(merchant.totalMinor,placed.totalMinor)
        assert.equal(merchant.items[0].quantity,1)
        console.log('matched order',order,merchant.totalMinor)
        await row.getByText('模拟发货').click()
        await row.getByText('已发货',{exact:true}).waitFor()
        await buy('Orders')
        await buy('Where is my order?')
        await buyer.getByText('Order #'+order+' is shipped. Tracking number: DEMO-'+order+'.',{exact:true}).waitFor()
        await buy('Confirm receipt')
        await buyer.getByText('COMPLETED',{exact:true}).waitFor()
        await click('商品管理')
        await page.locator('button.product').filter({hasText:product.title}).click()
        console.log('order PASS',order)
      }
      if(replay||['--withdraw','--publish-journey','--journey'].includes(process.argv[3])) {
        await click(withdraw)
        await page.locator('strong').filter({hasText:'已下架'}).waitFor()
        await hidden()
        assert.equal((await buyer.reload()).status(),404)
      }
      await click('退出登录')
      console.log(process.argv[3],'SEO and image PASS')
      return
    }
    if(process.argv[3]==='--history') {
      const rows=await (await page.request.get(api)).json()
      const failed=rows.find(row=>row.state==='FAILED'&&row.parent&&row.live)
      assert.ok(failed)
      await page.locator('[data-task="'+failed.id+'"]').click()
      await page.getByText(/请先核对用量/).waitFor()
      await page.getByRole('button',{name:'查看父版本'}).click()
      await page.getByRole('heading',{name:/已退回/}).waitFor()
      const approved=rows.find(row=>row.state==='APPROVED'&&row.parent===failed.parent)
      assert.ok(approved)
      await page.locator('[data-task="'+approved.id+'"]').click()
      await page.getByRole('button',{name:'打开商品当前版本'}).waitFor()
      await page.locator('details summary').click()
      await page.getByRole('button',{name:'查看文案步骤'}).click()
      await page.getByText(/生成文案 · 已保存/).waitFor()
      assert.equal((await (await browser.newPage()).request.get(api+'/'+approved.id+'/trace')).status(),401)
      await page.getByRole('button',{name:'退出登录'}).click()
      await page.getByText('商家登录').waitFor()
      assert.equal((await page.request.get(api+'/'+approved.id)).status(),401)
      console.log('history PASS')
      return
    }
    const resume=process.argv[3]==='--revise'
    let initial,first
    if(resume) {
      assert.match(process.argv[4],/^[a-f0-9-]{36}$/)
      initial=await (await page.request.get(api+'/'+process.argv[4])).json()
      assert.equal(initial.state,'REJECTED')
      first=initial.report.result.snapshot
      assert.equal(first.source,'CJ')
      await page.locator('[data-task="'+initial.id+'"]').click()
    } else {
    const keyword=page.locator('[name=keyword]')
    await keyword.fill('')
    assert.equal(await keyword.inputValue(),'')
    await keyword.pressSequentially('lamp $10 $20',{delay:80})
    assert.equal(await keyword.inputValue(),'lamp $10 $20')
    const rejected=page.waitForResponse(endpoint)
    await page.getByRole('button',{name:/查询 CJ/}).click()
    assert.equal((await (await rejected).json()).error,'REFINE_QUERY')
    assert.equal(await keyword.inputValue(),'lamp $10 $20')
    await page.getByText(/请改用英文商品词/).waitFor()
    console.log('invalid query retained PASS')
    if(process.argv[3]==='--invalid') {
      // 服务端已完成校验，但模拟浏览器没有收到响应。不要调用付费接口。
      let lost
      await page.route(endpoint,async route=>{
        lost=route.request().postDataJSON()
        assert.equal((await (await route.fetch()).json()).error,'REFINE_QUERY')
        await route.abort()
      },{times:1})
      await page.getByRole('button',{name:/查询 CJ/}).click()
      await page.getByText(/正在查询 CJ 美国仓/).waitFor()
      await page.getByText(/服务不可用或连接中断/).waitFor()
      await page.reload()
      await adminClick(page,'选品与文案')
      const retry=page.waitForResponse(endpoint)
      await adminClick(page,'继续原任务')
      const returned=await retry
      assert.deepEqual(returned.request().postDataJSON(),lost)
      assert.equal((await returned.json()).error,'REFINE_QUERY')
      await page.getByText(/请改用英文商品词/).waitFor()
      assert.equal(await page.getByText('继续原任务').count(),0)
      console.log('lost response recovered',lost.id)
      // 另测工作进程超时的前端处理，实际请求已在任务库中完成。
      await page.route(endpoint,async route=>{
        lost=route.request().postDataJSON()
        assert.equal((await (await route.fetch()).json()).error,'REFINE_QUERY')
        await route.fulfill({json:{error:'WORKER_TIMEOUT'}})
      },{times:1})
      await page.getByRole('button',{name:/查询 CJ/}).click()
      await page.getByText(/任务尚未返回结果/).waitFor()
      const resumed=page.waitForResponse(endpoint)
      await adminClick(page,'继续原任务')
      const replayed=await resumed
      assert.deepEqual(replayed.request().postDataJSON(),lost)
      assert.equal((await replayed.json()).error,'REFINE_QUERY')
      await page.getByText(/请改用英文商品词/).waitFor()
      console.log('worker timeout UI PASS')
      return
    }
    await keyword.fill('')
    if(query) await keyword.fill(query)
    else await keyword.pressSequentially('white desk lamp under $20',{delay:80})
    assert.equal(await keyword.inputValue(),query||'white desk lamp under $20')
    const response=page.waitForResponse(endpoint,{timeout:165000})
    await page.getByRole('button',{name:/查询 CJ/}).click()
    const report=await (await response).json()
    assert.ok(report.result?.items?.length,report.error||'No matches')
    first=report.result.items[0]
    if(!query) assert.equal(Number(report.result.maxUsd),20)
    if(!query) assert.match(first.name,/white/i)
    assert.ok(Number(first.usd)<=Number(report.result.maxUsd))
    const confirm=page.getByRole('button',{name:'确认选品并调用模型'})
    assert.equal(await confirm.count(),0)
    await page.getByText(first.name,{exact:false}).first().click()
    await confirm.waitFor()
    await page.getByRole('button',{name:'取消选品'}).click()
    assert.equal(await confirm.count(),0)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    console.log('CJ search PASS',report.result.items.length,report.durationMs)
    }
    if(process.argv[3]==='--review'||resume) {
      const click=name=>adminClick(page,name)
      const generate=async name=>{
        const pending=page.waitForResponse(r=>r.url()===api&&r.request().method()==='POST')
        await click(name)
        const started=await (await pending).json()
        assert.ok(started.id)
        await page.getByRole('heading',{name:/^(待审核|失败)/}).waitFor({timeout:190000})
        const job=await (await page.request.get(api+'/'+started.id)).json()
        assert.equal(job.state,'PENDING',job.report?.error)
        const facts=job.report.result.snapshot
        assert.equal(facts.id,first.id)
        assert.ok(facts.variants.every(v=>v.country==='US'&&v.warehouse>0&&Number(v.usd)<=20))
        console.log('PENDING',job.report.result.tokens)
        return job
      }
      if(!resume) {
        await page.getByText(first.name,{exact:false}).first().click()
        initial=await generate('确认选品并调用模型')
        await page.locator('[name=reason]').fill('Lead with the product type. Keep the title under 65 characters.')
        await click('退回')
      }
      const revision=await generate('调用模型返修')
      assert.equal(revision.parent,initial.id)
      if(!resume) {
        assert.ok(revision.report.result.content.title.length<65)
        assert.ok(initial.selectionId)
        assert.equal(revision.selectionId,initial.selectionId)
        await page.locator('details summary').click()
        await click('查看选品步骤')
        await page.getByText(/选品 · 已保存/).waitFor()
      }
      assert.equal(revision.report.result.sha256,initial.report.result.sha256)
      assert.notDeepEqual(revision.report.result.content,initial.report.result.content)
      await click('对比返修前后')
      await page.getByText('返修后',{exact:true}).waitFor()
      await click('查看父版本')
      await page.getByRole('heading',{name:/已退回/}).waitFor()
      await page.locator('[data-task="'+revision.id+'"]').click()
      await click('通过文案审核')
      if(revision.baseVersion!==0) {
        console.log('Existing product protected, skipping draft',revision.id)
        return
      }
      await createDraft(revision)
    }
    await page.getByRole('button',{name:'退出登录'}).click()
  } finally {await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})

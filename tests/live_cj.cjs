const {adminClick}=require('./admin_controls.cjs')
// 仅显式运行，真实 CJ 检索会消耗点数。
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = 'http://127.0.0.1:18120'
;(async()=>{
  assert.equal(process.argv[2],'test')
  const password=require('node:fs').readFileSync(0,'utf8').trim()
  assert.ok(password)
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try {
    const replay=process.argv[3]==='--replay'
    const page=await browser.newPage({viewport:{width:replay?1366:390,height:850}})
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
    if(['--publish','--withdraw','--inspect','--journey','--replay'].includes(process.argv[3])) {
      const id=Number(process.argv[4])
      assert.ok(Number.isSafeInteger(id)&&id>0)
      const product=await (await page.request.get(base+'/api/admin/products/'+id)).json()
      const jobs=await (await page.request.get(api)).json()
      const job=jobs.find(j=>j.state==='APPROVED'&&j.live&&j.parent&&j.title===product.title)
      const approved=await (await page.request.get(api+'/'+job.id)).json()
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
      await page.getByLabel('搜索商品',{exact:true}).fill(product.title)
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
      if(process.argv[3]==='--publish') {
        assert.equal(product.state,'DRAFT')
        await hidden()
        await click('审核通过')
        await click('确认发布')
      }
      const withdraw='下架在售版本 '+product.version
      await page.getByText(withdraw,{exact:true}).waitFor()
      const buyer=await browser.newPage({viewport:{width:390,height:850}})
      await buyer.goto(base+'/shop/index.html')
      await buyer.locator('[name=q]').fill(product.title)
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
      if(replay||process.argv[3]==='--journey') {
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
        await buy('Ask about this item')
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
      if(replay||['--withdraw','--journey'].includes(process.argv[3])) {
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
      await page.getByRole('button',{name:'创建待审草稿'}).waitFor()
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
    await page.locator('[name=keyword]').fill('帮我找一款白色台灯，预算20美元')
    const response=page.waitForResponse(endpoint,{timeout:65000})
    await page.getByRole('button',{name:/查询 CJ/}).click()
    const report=await (await response).json()
    assert.ok(report.result?.items?.length,report.error||'No matches')
    first=report.result.items[0]
    assert.equal(Number(report.result.maxUsd),20)
    assert.match(first.name,/white/i)
    assert.ok(Number(first.usd)<=20)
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
        await page.locator('[name=reason]').fill('Start with USB power. Keep the title under 65 characters.')
        await click('退回')
      }
      const revision=await generate('调用模型返修')
      assert.equal(revision.parent,initial.id)
      if(!resume) {
        assert.ok(initial.selectionId)
        assert.equal(revision.selectionId,initial.selectionId)
        await page.locator('details summary').click()
        await click('查看选品步骤')
        await page.getByText(/选品 · 已保存/).waitFor()
      }
      assert.equal(revision.report.result.sha256,initial.report.result.sha256)
      assert.notDeepEqual(revision.report.result.content,initial.report.result.content)
      await click('查看父版本')
      await page.getByRole('heading',{name:/已退回/}).waitFor()
      await page.locator('[data-task="'+revision.id+'"]').click()
      await click('通过文案审核')
      const image=await page.evaluate(()=>{
        const c=document.createElement('canvas')
        c.width=c.height=480
        const g=c.getContext('2d')
        g.fillStyle='#334652';g.fillRect(0,0,480,480)
        g.strokeStyle='#fff';g.lineWidth=16;g.lineCap='round'
        g.beginPath();g.moveTo(155,375);g.lineTo(325,375)
        for(const s of [-1,1]) {
          g.moveTo(240,375);g.bezierCurveTo(240,230,240+s*185,250,240+s*120,126)
          g.quadraticCurveTo(240+s*65,55,240+s*20,145)
        }
        g.stroke();g.fillStyle='#fff';g.font='18px sans-serif'
        g.textAlign='center';g.fillText('Illustration · Test store',240,442)
        return c.toDataURL().split(',')[1]
      })
      await page.locator('[name=image]').setInputFiles({name:'illustration.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')})
      const variant=revision.report.result.snapshot.variants[0]
      for(const [key,value] of Object.entries({sku:'TEST-'+variant.vid,label:variant.name,price:'29.95',stock:'2'}))
        await page.locator('[name='+key+']').fill(value)
      const saved=page.waitForResponse(api+'/'+revision.id+'/draft')
      await click('创建待审草稿')
      const draft=await (await saved).json()
      assert.ok(draft.id)
      await page.getByRole('button',{name:'审核通过'}).waitFor()
      assert.equal((await page.request.get(base+'/api/store/products/'+draft.id)).status(),404)
      console.log('draft PASS',draft.id)
    }
    await page.getByRole('button',{name:'退出登录'}).click()
  } finally {await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})

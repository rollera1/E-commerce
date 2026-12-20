// 仅操作本次新建的离线样例，不触发付费生成、商品发布或采购。
const {chromium}=require('playwright')
const {adminClick}=require('./admin_controls.cjs')
const assert=require('node:assert/strict')
const remote=process.argv.includes('--remote')
const base=remote?'http://127.0.0.1:18128':'http://127.0.0.1:18120'
;(async()=>{
  const pass=require('node:fs').readFileSync(0,'utf8').trim()
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try{
    const page=await browser.newPage({viewport:{width:390,height:900}})
    page.setDefaultTimeout(60000)
    const api=base+'/api/admin/copy'
    const click=name=>adminClick(page,name)
    assert.equal((await (await page.request.get(base+'/api/health')).json()).mode,remote?'preview':'test')
    await page.goto(base)
    await page.locator('[name=password]').fill(pass)
    await click('登录')
    await click('选品与文案')
    await click('样例')
    async function sample(name){
      const started=page.waitForResponse(r=>r.url()===api&&r.request().method()==='POST')
      await click(name)
      const job=await (await started).json()
      assert.equal(job.live,false)
      assert.equal(job.pid,'sample-lamp')
      assert.equal(job.state,'PENDING')
      await page.locator('[data-task="'+job.id+'"][aria-pressed=true]').waitFor()
      return job.id
    }
    const parent=await sample('离线台灯样例')
    await page.locator('[name=reason]').fill('Start with USB power')
    await click('退回')
    await page.getByRole('button',{name:'离线返修'}).waitFor()
    const child=await sample('离线返修')
    assert.notEqual(parent,child)
    await click('通过文案审核')
    await page.getByRole('button',{name:'创建待审草稿'}).waitFor()
    const read=async id=>(await page.request.get(api+'/'+id)).json()
    assert.equal((await read(parent)).state,'REJECTED')
    const revised=await read(child)
    assert.equal(revised.parent,parent)
    assert.equal(revised.state,'APPROVED')
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await click('退出登录')
    await page.getByText('商家登录').waitFor()
    console.log('offline review PASS')
  }finally{await browser.close()}
})().catch(e=>{console.error(e.stack);process.exitCode=1})

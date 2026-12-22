// 仅在隔离测试服务显式启用 RecoveryProbe 后运行。查询会消耗 CJ 点数。
const {chromium}=require('playwright')
const {adminClick}=require('./admin_controls.cjs')
const assert=require('node:assert/strict')
const base='http://127.0.0.1:18120'
const search=base+'/api/admin/copy/search'
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))

;(async()=>{
  assert.equal(process.argv[2],'--live-cj-test')
  const password=require('node:fs').readFileSync(0,'utf8').trim()
  assert.ok(password)
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try {
    const page=await browser.newPage({viewport:{width:1366,height:880}})
    page.setDefaultTimeout(60000)
    async function login() {
      assert.equal((await (await page.request.get(base+'/api/health')).json()).mode,'test')
      await page.goto(base)
      await page.locator('[name=username]').fill('admin')
      await page.locator('[name=password]').fill(password)
      await adminClick(page,'登录')
      await adminClick(page,'选品与文案')
    }
    await login()
    const keyword=page.locator('[name=keyword]')
    await keyword.fill('')
    await keyword.pressSequentially('white desk lamp under $20',{delay:70})
    const starting=page.waitForRequest(search)
    await page.getByRole('button',{name:/查询 CJ/}).click()
    const original=(await starting).postDataJSON()
    console.log('selection',original.id)
    await page.getByText(/正在查询 CJ 美国仓/).waitFor()
    await page.getByText(/服务不可用或连接中断/).waitFor({timeout:140000})
    console.log('service unavailable PASS')
    const deadline=Date.now()+300000
    while(Date.now()<deadline){
      try {
        if((await page.request.get(base+'/api/health',{timeout:3000})).ok())break
      } catch {}
      await delay(2000)
    }
    await login()
    await page.getByText(new RegExp(original.id)).waitFor()
    // 原租约可能尚未到期。只沿用原任务，不重新提交新编号。
    for(let n=0;n<24;n++){
      const pending=page.waitForResponse(search)
      await adminClick(page,'继续原任务')
      const response=await pending
      assert.deepEqual(response.request().postDataJSON(),original)
      const report=await response.json()
      if(report.error==='IN_PROGRESS'){
        console.log('waiting for original lease')
        await delay(12000)
        continue
      }
      assert.ok(report.result?.items?.length,report.error||'no products')
      await page.getByText(/已过滤.*可选/).waitFor()
      const trace=await (await page.request.get(base+'/api/admin/copy/'+original.id+'/trace')).json()
      assert.equal(trace.result.state,'succeeded')
      assert.equal(trace.result.attempt,2)
      for(const [tool,outcome] of [['cj_list_http','requested'],['selection','saved'],['recovery_probe','paused']]){
        assert.equal(trace.result.steps.filter(s=>s.tool===tool&&s.outcome===outcome).length,1)
      }
      console.log('recovery PASS',original.id)
      await adminClick(page,'退出登录')
      return
    }
    throw Error('lease timeout')
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})

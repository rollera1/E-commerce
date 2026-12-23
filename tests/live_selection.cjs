// 显式运行时访问真实 CJ，只读检索，不生成文案或发布。
const {chromium}=require('playwright')
const {adminClick}=require('./admin_controls.cjs')
const assert=require('node:assert/strict')
const base='http://127.0.0.1:18120'

;(async()=>{
  assert.equal(process.argv[2],'--live-test')
  const password=require('node:fs').readFileSync(0,'utf8').trim()
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try{
    const page=await browser.newPage({viewport:{width:390,height:860}})
    page.setDefaultTimeout(90000)
    assert.equal((await (await page.request.get(base+'/api/health')).json()).mode,'test')
    const api=base+'/api/admin/copy'
    assert.equal((await page.request.get(api+'/selections')).status(),401)
    await page.goto(base)
    await page.locator('[name=username]').fill('admin')
    await page.locator('[name=password]').fill(password)
    await adminClick(page,'登录')
    await adminClick(page,'选品与文案')
    const keyword=page.locator('[name=keyword]')
    for(const [query,term,limit] of [['桌面收纳盒，预算15美元','desk organizer',15],['美国仓理线夹，库存至少20件，预算10美元','cable clip',10]]){
      await keyword.fill(query)
      const pending=page.waitForResponse(base+'/api/admin/copy/search',{timeout:165000})
      await page.getByRole('button',{name:/查询 CJ/}).click()
      const response=await pending
      const report=await response.json()
      assert.ok(report.result,report.error)
      assert.equal(report.result.keywords[0],term)
      assert.equal(Number(report.result.maxUsd),limit)
      assert.equal(report.result.minStock,term==="cable clip"?20:1)
      assert.ok(report.result.items.every(i=>Number(i.usd)<=limit&&i.warehouse>=report.result.minStock))
      await page.getByText(/已过滤.*可选/).waitFor()
      if(!report.result.items.length) await page.getByText(/没有合适的商品/).waitFor()
      for(const item of report.result.items.filter(item=>item.highUsd)){
        assert.ok(Number(item.highUsd)>=Number(item.usd))
        await page.getByText('USD '+item.usd+' – '+item.highUsd,{exact:false}).first().waitFor()
      }
      assert.equal(await keyword.inputValue(),query)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      const original=response.request().postDataJSON()
      const trace=async()=> (await (await page.request.get(api+'/'+original.id+'/trace')).json()).result
      const before=await trace()
      assert.equal(before.steps.filter(s=>s.tool==='cj_list_http'&&s.outcome==='requested').length,report.result.keywords.length)
      await adminClick(page,'选品历史')
      const entry=page.locator('[data-selection="'+original.id+'"]')
      await entry.getByText(/CJ 列表请求/).waitFor()
      await keyword.fill('different query')
      const restored=page.waitForResponse(api+'/search')
      await entry.getByRole('button',{name:'查看已保存结果'}).click()
      const saved=await restored
      assert.deepEqual(saved.request().postDataJSON(),original)
      assert.deepEqual((await saved.json()).result,report.result)
      assert.equal(await keyword.inputValue(),query)
      assert.deepEqual(await trace(),before)
      if(report.result.items.length){
        await page.getByText(report.result.items[0].name,{exact:false}).first().click()
        const confirm=page.getByRole('button',{name:'确认选品并调用模型'})
        await confirm.waitFor()
        await page.locator('[name=maxUsd]').fill('2')
        await page.getByText(/条件已更改/).waitFor()
        assert.equal(await confirm.count(),0)
      }
      console.log(term,limit,report.result.items.length,original.id,'history PASS')
    }
    await adminClick(page,'退出登录')
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})

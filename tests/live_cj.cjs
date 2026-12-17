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
    const page=await browser.newPage({viewport:{width:390,height:850}})
    assert.equal((await (await page.request.get(base+'/api/health')).json()).mode,'test')
    const endpoint=base+'/api/admin/copy/search'
    const denied=await page.request.post(endpoint,{headers:{Origin:base,'X-Shop-Request':'1'},
      data:{keyword:'desk lamp',maxUsd:25}})
    assert.equal(denied.status(),401)
    await page.goto(base)
    await page.locator('[name=password]').fill(password)
    await page.getByRole('button',{name:'登录'}).click()
    await page.getByRole('button',{name:'选品与文案'}).click()
    await page.locator('[name=keyword]').fill('帮我找一款白色台灯，预算20美元')
    const response=page.waitForResponse(endpoint,{timeout:65000})
    await page.getByRole('button',{name:/查询 CJ/}).click()
    const report=await (await response).json()
    assert.ok(report.result?.items?.length,report.error||'No matches')
    const first=report.result.items[0]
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
    await page.getByRole('button',{name:'退出登录'}).click()
  } finally {await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})

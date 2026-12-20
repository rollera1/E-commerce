const {adminClick}=require('./admin_controls.cjs')
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

async function check(browser,width) {
  const page = await browser.newPage({viewport:{width,height:850}})
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  let product
  let job
  let authenticated = false
  await page.route('**/*', route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== 'http://127.0.0.1:18120') return route.abort()
    const target = url.pathname
    if (target === '/' || /^\/assets\/[\w-]+\.(js|css)$/.test(target)) {
      return route.fulfill({path:path.join(__dirname,'../admin-web/dist',target==='/'?'index.html':target)})
    }
    if (target === '/api/admin/session') {
      if (req.method() !== 'GET') authenticated = req.method()==='POST'
      return route.fulfill({json:{configured:true,authenticated}})
    }
    if (target.startsWith('/api/admin/copy')) {
      if (target.endsWith('/review')) {
        const review=req.postDataJSON()
        job.state=review.approve?'APPROVED':'REJECTED'
        job.reason=review.reason
      } else if (req.method()==='POST') {
        job={...req.postDataJSON(),baseVersion:0,state:'PENDING',report:{result:{tokens:0,content:{
          title:'Desk lamp',description:'Test',seoTitle:'Desk lamp',metaDescription:'Test',bulletPoints:['A','B'],tags:['lamp']
        }}}}
      }
      if(target.endsWith('/copy') && req.method()==='GET') return route.fulfill({json:job?[job]:[]})
      return route.fulfill({json:job})
    }
    if (target === '/api/admin/products') {
      if (req.method() === 'POST') {
        const draft = req.postDataJSON()
        product = {...draft,id:1,version:1,state:'DRAFT',published:null,
          variants:draft.variants.map(v=>({...v,priceMinor:995,available:v.stock,onHand:v.stock,stockVersion:1}))}
        return route.fulfill({json:{id:1,version:1}})
      }
      return route.fulfill({json:{currency:'USD',items:product?[product]:[]}})
    }
    if (target.endsWith('/approve')) product.state='APPROVED'
    if (target.endsWith('/publish')) {product.state='LIVE';product.published=1}
    if (target.endsWith('/withdraw')) {product.state='RETIRED';product.published=null}
    return route.fulfill({json:product})
  })
  const button = name => adminClick(page,name)
  const fits = async () => assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await page.goto('http://127.0.0.1:18120/')
  await page.locator('[name=username]').fill('admin')
  await page.locator('[name=password]').fill('synthetic-test-only')
  await button('登录')
  await button('＋ 新建商品')
  await page.getByRole('button',{name:'保存草稿',exact:true}).waitFor()
  await fits()
  for (const [name,value] of Object.entries({title:'便携阅读灯',description:'合成测试商品',sku0:'LAMP-1',label0:'白色',price0:'9.95',stock0:'4'})) {
    await page.locator('[name='+name+']').fill(value)
  }
  await page.locator('[name=image]').setInputFiles({name:'test.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
  await button('保存草稿')
  await button('审核通过')
  await button('确认发布')
  await page.getByText('下架在售版本 1').waitFor()
  await fits()
  await button('下架在售版本 1')
  await page.locator('strong').filter({hasText:'已下架'}).waitFor()
  await button('选品与文案')
  await button('离线台灯样例')
  await page.locator('[name=reason]').fill('Mention USB power')
  await button('退回')
  await button('离线返修')
  await button('通过文案审核')
  await page.getByText('创建待审草稿').waitFor()
  await fits()
  await button('退出登录')
  await page.getByText('商家登录').waitFor()
  assert.deepEqual(errors,[])
  await page.close()
  console.log(width,'OK')
}

;(async()=>{
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try { for (const width of [1366,390]) await check(browser,width) }
  finally { await browser.close() }
})().catch(error=>{console.error(error);process.exitCode=1})

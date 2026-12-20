const {chromium}=require('playwright')
const {randomBytes}=require('node:crypto')
const assert=require('node:assert/strict')
const {adminClick}=require('./admin_controls.cjs')
const base='http://127.0.0.1:18120'
const admin=base+'/api/admin/products'
const headers={Origin:base,'X-Shop-Request':'1'}

async function check(browser,width,pass){
  const viewport={width,height:900}
  const page=await browser.newPage({viewport})
  const buyer=await browser.newPage({viewport})
  page.setDefaultTimeout(60000)
  const click=name=>adminClick(page,name)
  assert.equal((await (await page.request.get(base+'/api/health')).json()).mode,'test')
  await page.goto(base)
  await page.locator('[name=username]').fill('admin')
  await page.locator('[name=password]').fill(pass)
  await click('登录')
  await page.locator('button.product').first().waitFor()
  const key=randomBytes(8).toString('hex').toUpperCase()
  const title='Lamp '+key+' v1'
  const colors=await page.evaluate(()=>['#888','#14594a','#eeaa22','#68254d','#002951'].map(color=>{
    const c=document.createElement('canvas')
    c.width=c.height=120
    const ctx=c.getContext('2d')
    ctx.fillStyle=color
    ctx.fillRect(0,0,120,120)
    ctx.fillStyle='#fff'
    ctx.fillRect(45,12,30,96)
    return c.toDataURL().split(',')[1]
  }))
  const draft={sourceKey:key,generationKey:key+'1',baseVersion:0,currency:'USD',title,
    description:'Gallery test',image:colors[0],variants:[{sku:key,label:'White',price:'9.95',stock:3}]}
  const created=await page.request.post(admin,{headers,data:draft})
  assert.ok(created.ok())
  const id=(await created.json()).id
  const url=admin+'/'+id+'/photos'
  const store=base+'/api/store/products/'+id
  const read=async()=> (await page.request.get(url+'?version=1')).json()
  const put=data=>page.request.put(url,{headers,data})
  const dialog=page.getByRole('dialog')
  const upload=async(name,index)=>{
    const choose=page.waitForEvent('filechooser')
    await click(name)
    await (await choose).setFiles({name:'sample.png',mimeType:'image/png',buffer:Buffer.from(colors[index],'base64')})
    await dialog.locator('.photo-view[src="data:image/png;base64,'+colors[index]+'"]').waitFor()
  }
  try{
    assert.equal((await buyer.request.get(url+'?version=1')).status(),401)
    const original=await read()
    assert.deepEqual(original.images,[])
    assert.equal((await buyer.request.put(url,{headers,data:original})).status(),401)
    assert.equal((await put({...original,images:colors})).status(),400)
    assert.equal((await put({...original,images:[colors[1],colors[1]]})).status(),400)
    assert.equal((await put({...original,images:[colors[1],'YWJj']})).status(),400)
    assert.equal((await put({...original,version:2})).status(),409)
    await click('全部')
    await page.locator('button.product[title="'+title+'"]').click()
    await click('管理图片')
    await upload('添加附图',1)
    await upload('添加附图',2)
    await click('前移')
    await click('保存图片')
    await dialog.waitFor({state:'hidden'})
    const saved=await read()
    assert.deepEqual(saved.images,[colors[2],colors[1]])
    assert.equal((await put({...original,images:[colors[3]]})).status(),409)
    assert.ok((await put(saved)).ok())
    assert.equal((await buyer.request.get(store+'/image?slot=1')).status(),404)
    await click('审核通过')
    await click('确认发布')
    await page.getByText('下架在售版本 1',{exact:true}).waitFor()
    await click('管理图片')
    await upload('替换图片',3)
    await click('后移')
    await click('保存图片')
    await dialog.waitFor({state:'hidden'})
    await buyer.goto(base+'/shop/products/'+id)
    for(const [index,color] of [1,3].entries()){
      await buyer.getByRole('button',{name:'View photo '+(index+2)}).click()
      await buyer.locator('.gallery>img').evaluate(i=>i.decode())
      const actual=await buyer.request.get(store+'/image?slot='+(index+1))
      assert.equal((await actual.body()).toString('base64'),colors[color])
    }
    await click('管理图片')
    await click('移除')
    await click('关闭')
    await click('放弃修改')
    assert.deepEqual((await read()).images,[colors[1],colors[3]])
    const current=await read()
    const writes=await Promise.all([2,4].map(i=>put({...current,images:[colors[i]]})))
    assert.deepEqual(writes.map(r=>r.status()).sort(),[200,409])
    assert.equal((await buyer.request.get(store+'/image?slot=2')).status(),404)
    console.log(width,'gallery PASS',id)
  }finally{
    const item=await (await page.request.get(admin+'/'+id)).json()
    assert.equal(item.title,title)
    if(item.state==='LIVE'){
      const hidden=await page.request.post(admin+'/'+id+'/withdraw',{headers,data:{version:1}})
      assert.ok(hidden.ok())
    }
    assert.equal((await buyer.request.get(store+'/image?slot=1')).status(),404)
    await page.close()
    await buyer.close()
  }
}
;(async()=>{
  const pass=require('node:fs').readFileSync(0,'utf8').trim()
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  try{for(const width of [1366,390])await check(browser,width,pass)}
  finally{await browser.close()}
})().catch(e=>{console.error(e.stack);process.exitCode=1})

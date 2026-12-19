async function adminClick(page,name) {
  const button=label=>page.getByRole('button',{name:label,exact:true})
  if(['经营概览','操作记录','店铺设置','商品管理','订单管理','客服会话','选品与文案'].includes(name)){
    await page.locator('.topbar').waitFor()
    if(!await button(name).isVisible()&&await button('导航菜单').isVisible())
      await button('导航菜单').click()
  }
  await button(name).click()
}
module.exports={adminClick}

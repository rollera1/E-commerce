# E-commerce Agent 2.0

面向美国市场的多智能体电商独立站，提供中文商家工作台和英文买家店铺。商家可以用中文提出选品需求，审核英文文案，决定何时发布商品。买家可以搜索商品、模拟下单，并向客服追问商品细节或查询自己的订单。

> 当前版本用于非商业演示。店铺以美元计价，付款、发货和收货均为模拟流程。查询 CJ 和调用模型可能消耗真实额度。

## 从一条选品需求开始

> 帮我找美国仓理线夹，库存至少 20 件，预算 10 美元。

1. **选品**　解析品类、预算和库存条件，筛选 CJ 商品。生成文案前再次核对同一个美国仓规格的价格和库存。
2. **文案与 SEO**　根据商品资料生成英文标题、卖点、描述和搜索摘要。商家可以填写退回原因，对比返修前后的版本，再决定是否通过。
3. **上架与成交**　确认规格、主图、售价和库存，保存草稿并审核发布。买家在英文店铺搜索商品、加购并模拟结算，商家在订单中心核对明细。
4. **售后支持**　客服依据有效资料回答问题，结合上一轮引用处理追问。订单查询限当前买家，资料失效或依据不足时转人工。

## 系统结构

| 模块 | 实现 | 职责 |
| --- | --- | --- |
| [商家工作台](admin-web/src) | React、TypeScript | 经营概览、选品审核、商品、订单与客服接管 |
| [买家店铺](storefront/src) | React、TypeScript | 分类与搜索、商品详情、购物袋、结算和客服 |
| [业务服务](backend-java/src/main/java/shop) | Java 25、Spring Boot、MySQL | 登录与权限、商品版本、库存预留、订单状态和 Agent 调度 |
| [智能体](ai-python) | Python、PostgreSQL | 选品、英文文案与 SEO、客服检索和任务恢复 |
| [数据库](database/postgres) | PostgreSQL | 任务记录、执行步骤、检查点与知识资料 |

商家可以从选品历史找回原任务。已保存的结果会复用，外部调用结果不确定时需人工核对，避免重复消耗额度。库存、付款和订单归属由业务服务校验。

## 构建与测试

前端从仓库根目录构建，随后打包 Java 服务。可使用近期的 Node.js、JDK 25、Maven 3.9 和 Python 3.12。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
mvn -f backend-java/pom.xml clean package
python -m unittest discover -s ai-python -v
```

完整联调还需要独立的 MySQL、PostgreSQL 测试环境和相应配置。未配置测试数据库时，部分 Python 用例会跳过。[启动脚本](scripts/shop.ps1) 面向已配置远程数据库和 SSH 的 Windows 环境，不会自动创建数据库。仓库不包含凭据。

## 进一步阅读

- [选品规则](ai-python/selection.py) · [文案审核与商品交接](backend-java/src/main/java/shop/CopyJobs.java)
- [客服依据与追问](ai-python/support.py) · [任务恢复](ai-python/runtime.py)
- [多商品交易联调](tests/live_multi.cjs) · [知识更新与人工接管](tests/live_knowledge.cjs) · [中断恢复联调](tests/live_recovery.cjs)

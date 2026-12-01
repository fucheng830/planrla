# Changelog

All notable changes to Planrla will be documented in this file.


## [0.17.0](https://github.com/fucheng830/planrla/compare/v0.16.0...v0.17.0) (2026-12-01)

### New Features

* **chat:** 图片上传改万向文件上传，支持多种格式 (REQ-060 走查续) ([e1fc512](https://github.com/fucheng830/planrla/commit/e1fc51276c262cd609ef372c85e27d62328f6749))
* **chat:** 图片上传改万向文件上传，支持多种格式 (REQ-060 走查续) ([638ab31](https://github.com/fucheng830/planrla/commit/638ab31cb7e14cdb92beedbbbe6b781c9f48b360))
* **ui:** 后台任务迁入扩展栏 tab（内容内嵌，不再弹窗）+ 消息盒子入口隐藏收尾 ([116c1ec](https://github.com/fucheng830/planrla/commit/116c1ec4b5c364ca33f9bc9bb1912f967a758eae))
* **ui:** 后台任务入口迁移到扩展栏（定时后面）+ 移除提示条 + 输入框清理 ([bd965a9](https://github.com/fucheng830/planrla/commit/bd965a9fdf25f69697e802645dfbf963524aade7))

### Bug Fixes

* **chat:** 补提交 ChatComposer 的斜杠按钮移除与权限圆点改动 ([12c1086](https://github.com/fucheng830/planrla/commit/12c1086f7023ff12fe8959d1733d91aa297a681a))
* **chat:** 令牌按钮改 wanxiang 同款——Zap 图标轻量胶囊 (REQ-060 走查续) ([8edaec5](https://github.com/fucheng830/planrla/commit/8edaec511ba971db0d5207a0fe8bc44156c137c7))
* **chat:** 权限模式按钮改纯圆点（26px），宽度压缩 (REQ-060 走查续) ([06e8d24](https://github.com/fucheng830/planrla/commit/06e8d24820335894c368490396be4761debf54ad))
* **chat:** 移除输入框底部的斜杠命令按钮 ([34a0caa](https://github.com/fucheng830/planrla/commit/34a0caacd090dca44711dc2da2b0f30a612ec3ba))
* **sidebar:** Load more 按钮时机与对齐修正 (REQ-060 走查续) ([538602d](https://github.com/fucheng830/planrla/commit/538602de59d182a5063a1a0df9210e63b3fefcfb))

### Maintenance

* 建立 0.17.0-dev 开发通道 ([9bfb127](https://github.com/fucheng830/planrla/commit/9bfb127bb068e4e9e63dda0eff03f4d0a5813f97))

## [0.16.0](https://github.com/fucheng830/planrla/compare/v0.15.0-dev...v0.16.0) (2026-12-01)

### New Features

* **db:** REQ-059 影子表/状态表结构与三阶段幂等迁移 ([4189e0e](https://github.com/fucheng830/planrla/commit/4189e0e1e4e43f4a716d0a37db0b812b8a56414c))
* **extension:** 项目目录树移入右侧扩展栏 (REQ-058) ([c144c84](https://github.com/fucheng830/planrla/commit/c144c84b8c13e445c1b7365532b754d2eb54f780))
* **search:** 按消息提取与分块的纯函数 (REQ-059) ([117c16d](https://github.com/fucheng830/planrla/commit/117c16d115bf157ab1d1649e8d039e4b3e146559))
* **search:** 增量/全量索引器与影子迁移 (REQ-059 Task 5) ([25be471](https://github.com/fucheng830/planrla/commit/25be4710a7991beacefa10f43ccf31766f2428f4))
* **search:** BM25 重算、query 切词与状态仓储 (REQ-059) ([27d1ab6](https://github.com/fucheng830/planrla/commit/27d1ab636e8cc244fe3727453dad616dc660f665))
* **search:** multi 阶段查询分流与同步器增量接线 (REQ-059 Task 6) ([1213436](https://github.com/fucheng830/planrla/commit/12134361692a875943832d539ebbc2f1e3a1966e))
* **server:** REQ-059 三阶段启动接线 + 大文件分块读修复 (Task 7) ([7ddf356](https://github.com/fucheng830/planrla/commit/7ddf356374b9f9f8b5a31235217cb55ba36a2712))
* **sidebar:** 精简项目行与列表布局 (REQ-057) ([f91215b](https://github.com/fucheng830/planrla/commit/f91215bf362b46bbbcbd2f7b8cfd8f74312c094e))
* **ui:** 工作台页面移入右侧扩展栏，消息盒子入口隐藏 (REQ-060) ([a8fad63](https://github.com/fucheng830/planrla/commit/a8fad631d308af9f5224f37b5e53bc9340fad704))

### Bug Fixes

* **chat:** 助手消息头去掉重复的 provider code chip (REQ-057) ([9397f7b](https://github.com/fucheng830/planrla/commit/9397f7bf48fc0e7dca68338bc2435c666972525f))
* **chat:** turn 文件编辑卡不再显示 +0 -0,文件数按去重统计 (REQ-057) ([14df715](https://github.com/fucheng830/planrla/commit/14df7154975d47297ecd3d6f9a711aa4823e5eac))
* **extension:** Review 标签打开文件时保留 diff (REQ-058) ([ac03dcb](https://github.com/fucheng830/planrla/commit/ac03dcb4b4eaaff7b6961a195df05d9f3043ca2b))
* **file-tree+sidebar:** 修复文件树加载闪空状态 + 清理死代码 (REQ-057 走查遗留) ([866aa78](https://github.com/fucheng830/planrla/commit/866aa78301f0d9750e4be6640c463c6fb9ffed35))
* **i18n:** browserUse 标签改为「浏览器会话」以区分内置浏览器 ([30be701](https://github.com/fucheng830/planrla/commit/30be701f478d319e2938bc2641c08f73a82c8dfd))
* **search:** 切换后立即对账补齐未索引会话 + E2E 验收证据 (REQ-059) ([46979f1](https://github.com/fucheng830/planrla/commit/46979f1ca1e0b4c91f88a31fce6e3376de572981))
* **server:** 会话标题改为倒读文件尾部,修复 API 内存溢出 (REQ-058) ([ccd5c4b](https://github.com/fucheng830/planrla/commit/ccd5c4bbc4931e553f5011be5ee52f1ba39fac2e))
* **sidebar:** rail「会话」不再切进无出口的旧会话列表,聊天页下默认高亮 (REQ-057) ([905f83e](https://github.com/fucheng830/planrla/commit/905f83efcc35a95f7bf94962da12795598c4750f))
* **ui:** 代码块复制按钮改浅色玻璃态，贴深色代码块不再发灰 (REQ-057) ([04b9ca1](https://github.com/fucheng830/planrla/commit/04b9ca1915fe7488a68a430c9e3c500c2df380c2))
* **ui:** 对齐左侧导航与收件箱，标清 provider 连接态 (REQ-057) ([63f91e8](https://github.com/fucheng830/planrla/commit/63f91e89110f6a5c09ceb263bf2fdc53d3eea495))
* **ui:** 工作台 rail 去掉重复内侧边线,只保留外框单线 (REQ-057) ([ac1104e](https://github.com/fucheng830/planrla/commit/ac1104eff9943975ed62fc28ecf6dff176a93418))
* **ui:** 工作台页面顶栏不再重复页内标题 (REQ-057) ([0643195](https://github.com/fucheng830/planrla/commit/06431953297fe50d87196e7389f7e2a997694e0f))
* **ui:** 工作台页面整体隐藏顶栏 (REQ-057) ([78ac04b](https://github.com/fucheng830/planrla/commit/78ac04bccca5e08cc3fb4759b81d43162fbad08a))
* **ui:** 画布底色改纯白,分隔只靠边线与卡片阴影 (REQ-057) ([eded4d5](https://github.com/fucheng830/planrla/commit/eded4d5cfa145d8f2db5b2c300665b9099565b7a))
* **ui:** 恢复品牌蓝主色并把深灰登录按钮归并到 primary (REQ-056) ([dbe9db2](https://github.com/fucheng830/planrla/commit/dbe9db2422e9daaa0bdefb31c8a557762a4bed73))
* **ui:** 将快捷键提示移入输入框占位 (REQ-057) ([f395e40](https://github.com/fucheng830/planrla/commit/f395e401295c9acce8224e61f3c0c320f5067015))
* **ui:** 居中新会话标题组并拉开副标题间距 (REQ-057) ([3df04f8](https://github.com/fucheng830/planrla/commit/3df04f821a413bea53c9fb8fa473fa07f2c6c1a9))
* **ui:** 卡片边框改用 line-strong,与 rail 分隔线粗细感一致 (REQ-057) ([8ae0d0d](https://github.com/fucheng830/planrla/commit/8ae0d0d7646ce25d1d4be0360e1242494c3e47e5)), closes [c6d3e2/#d2dbe7](https://github.com/c6d3e2/planrla/issues/d2dbe7)
* **ui:** 卡片边框统一用 --ds-border,与 rail 分隔线同色同感 (REQ-057) ([a6d0ef8](https://github.com/fucheng830/planrla/commit/a6d0ef8091e1831ad8758f6685b8a7673f0cacb9))
* **ui:** 日程任务移入扩展栏；报告问题/加入社区移入设置 (REQ-060 续) ([542f019](https://github.com/fucheng830/planrla/commit/542f019a47af608bd33b78339e3b83f85f5ccb45))
* **ui:** 日程页日历居中并限宽,不再贴左满铺 (REQ-057) ([527b284](https://github.com/fucheng830/planrla/commit/527b284a0775a79b0a56e1b560e732630dff296f))
* **ui:** 设置弹窗关闭按钮移到标题栏最右 (REQ-057) ([8078aec](https://github.com/fucheng830/planrla/commit/8078aec5eda305148f6b0f0e2801e6a869bec3f1))
* **ui:** 统一各页面左侧分隔线视觉 (REQ-057) ([8b9daa1](https://github.com/fucheng830/planrla/commit/8b9daa17a85105f68fdbf0bc2c3b99fb6cf5d1e1))
* **ui:** 消息盒子卡片贴齐 rail 边线,消除不一致空隙 (REQ-057) ([4b0b49a](https://github.com/fucheng830/planrla/commit/4b0b49a3cc4343f102fc2d89c124c269bbcfe239))
* **ui:** 消息盒子收件箱面板补左边线 (REQ-057) ([ba1fc41](https://github.com/fucheng830/planrla/commit/ba1fc410b372c2c1f43f30b78b0699455467d3a6))
* **ui:** 斜杠命令按钮改为 / 图标，插件安装按钮归并主色 (REQ-057) ([688f7bf](https://github.com/fucheng830/planrla/commit/688f7bfa4b7f6a7897db83b35689597775e387e7))
* **ui:** 移除 rail 顶部 Planrla logo 占位 ([c383b49](https://github.com/fucheng830/planrla/commit/c383b49df62f9b19455d3f722349eed951725bba))
* **ui:** 移除顶栏终端切换图标 (shell 入口) ([48a657c](https://github.com/fucheng830/planrla/commit/48a657c712aea1dd1590a9fbe0e7b90a2df1d4e6))
* **ui:** 隐藏浏览器会话（browserUse）功能入口 (REQ-059 验收后隐藏) ([f4b7ac4](https://github.com/fucheng830/planrla/commit/f4b7ac4e33e211aa108e99972565cc679ec6a231))
* **ui:** 增加新会话标题与项目副标题间距 (REQ-057) ([69bc4b2](https://github.com/fucheng830/planrla/commit/69bc4b28344f5b6e13c63b68b0c3625383c9db12))
* **ui:** 助手消息头显示真实 provider,不再写死 Codex (REQ-057) ([0c6d458](https://github.com/fucheng830/planrla/commit/0c6d458dd827a7d3647725e0ca0a33b094d60e2f))
* **ui:** turn 头改为折叠箭头+16px 图标规范 (REQ-057) ([434a1fc](https://github.com/fucheng830/planrla/commit/434a1fcfa45a2dd28f301d6aa50b5063c8525489))
* **ui:** turn 头用 provider logo 替换通用箭头 (REQ-057) ([3a79b4d](https://github.com/fucheng830/planrla/commit/3a79b4db37986d8045f446f07484eed41be7b690))

### Refactoring

* **tasks:** 后台任务面板按钮改为图标 ([252d34c](https://github.com/fucheng830/planrla/commit/252d34c8945477f84175dd3d29f670fe8583d1d5))

### Documentation

* 记录 API 内存溢出的根因与修复 ([1d992db](https://github.com/fucheng830/planrla/commit/1d992db150e6c0264a77cda05d3956d8ff8cb518))
* **backlog:** 补录 REQ-060（工作台页面重排）accepted 条目 ([4339404](https://github.com/fucheng830/planrla/commit/4339404a8578055f4032642a845411142e3a493a))
* **backlog:** 回填 REQ-037/034 为 accepted ([65329cb](https://github.com/fucheng830/planrla/commit/65329cb824741b0a9c9bc9cebcf440b7165f31f5))
* **contributing:** 贡献条款对齐 GPL-3.0(inbound=outbound) ([effef0c](https://github.com/fucheng830/planrla/commit/effef0c88cf80967eb0875a4779ae186793a9283))
* **license:** NOTICE 改 GPL 合规声明并补上游 AGPL-3.0 致源 ([c6e9b19](https://github.com/fucheng830/planrla/commit/c6e9b19ca97bddf11231bc3d14f13ee75d5d2309))
* **process:** 补回 REQ-058 规格计划并回填 REQ-057/058 条目 ([6da033a](https://github.com/fucheng830/planrla/commit/6da033a59fec83a8a1dfa5153921638d1ed4889c))
* **process:** 立项 REQ-059 会话搜索索引增量更新,并更正 REQ-058 的两处记录 ([d22ceea](https://github.com/fucheng830/planrla/commit/d22ceeaa300f06586c7e9d19372ac02b7ba9a2c2))
* **process:** REQ-057 补记 rail「会话」回归修复与验证结果 ([124fe1b](https://github.com/fucheng830/planrla/commit/124fe1bd01beb10721d05330e4b73a8212cc0eca))
* **process:** REQ-057/058 Archie 验收通过，review → accepted ([3095803](https://github.com/fucheng830/planrla/commit/30958038f46a30bba4f47486cdbab98914400166))
* **readme:** npm 包未发布前移除全部 npx 指引,防引流落地踩空 ([a9dd4ec](https://github.com/fucheng830/planrla/commit/a9dd4ece1da05dbf5848808c32623f23ed0967bb))
* **req-058:** 补录验收证据并记录会话索引全量重建问题 ([0ffd32f](https://github.com/fucheng830/planrla/commit/0ffd32fbe6b05d288ad674f46851f6194da9769d))
* **req-059:** 补录标准 2 的 30 分钟采样结果（字面 FAIL，改善约 7 倍） ([b1b462b](https://github.com/fucheng830/planrla/commit/b1b462b9167026b8305a671b387ecf28c223abca))
* **req-059:** 会话搜索索引增量更新的 spec 与调研结论 ([0123fb5](https://github.com/fucheng830/planrla/commit/0123fb5427eb385357e89a75fd61931b48853785))
* **req-059:** 实施计划（排序基线 → 增量索引 → 影子迁移 → 分流接线） ([7ca8baf](https://github.com/fucheng830/planrla/commit/7ca8baf928fe5b326d73604f93cd73d749a2b6ef))
* **req-059:** 同步归档范围、孤儿选择与首次全量重扫数据 ([3cb59d2](https://github.com/fucheng830/planrla/commit/3cb59d2c657040af376c828b1a2f3e259d79d80a))
* **req-059:** 修正增量索引 spec 的 token 计数、迁移窗口与首次重扫规模 ([56d2c18](https://github.com/fucheng830/planrla/commit/56d2c18fce37964bb90aeffe4d9becf6bbc6ffde))
* **req-059:** 验收证据与回顾 (REQ-059 Task 8) ([174dc2d](https://github.com/fucheng830/planrla/commit/174dc2d117d7d233617c44b619bb788f8189b385))
* **req-059:** Archie 验收通过，状态 review → accepted ([ce73115](https://github.com/fucheng830/planrla/commit/ce73115bb0ef7be26fb010062e97404208f8a0d6))

### Maintenance

* 建立 0.16.0-dev 开发通道 ([3854f22](https://github.com/fucheng830/planrla/commit/3854f2298bd731ae57126749ecddba9ad1c54a15))
* 移除 UI→Kimi 强制分流指令并同步 lockfile 版本 ([213ce81](https://github.com/fucheng830/planrla/commit/213ce811b7fc8028f1ea4175aafbdb0f4725c020))

### Tests

* **db:** 归档保留测试对齐 86d19687 的有意行为变更 ([4195264](https://github.com/fucheng830/planrla/commit/41952648ec0e770916a7db7c1ed1db020d612e69))
* **search:** 固化 REQ-059 排序回归基线（单行 vs 多行重算） ([c1fb245](https://github.com/fucheng830/planrla/commit/c1fb2455289906dd809e771a27f18ba120b7611c))
* **search:** 排序断言改为显式 (score, sid) 排序比较 ([fca2e3b](https://github.com/fucheng830/planrla/commit/fca2e3bed4a4629e79e8776f615ab9ed95303b83))

## [0.15.0-dev](https://github.com/fucheng830/planrla/compare/v0.14.0...v0.15.0) (开发线 · 2026-08-21 起打包,未正式发布)

### New Features

* **relay:** 远程访问中继上线 — 手机经 api.planrla.com 接管本机(GTM T1/T2/T4/T5/T7/T8):relay-client mux 协议客户端(HTTP 转发 + WS 桥接 + 指数退避重连)、二进制透传 + `__relay` cookie 会话、用量计量 `/api/usage`、激活漏斗埋点(posthog)、官网/README relay 叙事
* 详见 `docs/process/releases/v0.15.0.md`

### Bug Fixes

* **zcode:** 会话同步 `no such column: created_at` — 旧库缺列由启动迁移自动补齐
* **landing:** latest.json 构建时从 `docs/process/releases/` 生成,不再手写

> **版本策略(2026-11-17)**:生产版钉死 **v0.14.0**(R2 feed `desktop/`,产物固化于 `release-prod/0.14.0/`);开发线版本号 `0.15.0-dev`,开发构建发布到 R2 `desktop-dev/` 前缀,与生产 feed 隔离。发布 0.15.0 正式版时 package.json 回到 `0.15.0` 对齐 tag(单轨规则不变)。

## [0.14.0](https://github.com/fucheng830/planrla/compare/v0.13.0...v0.14.0) (2026-08-11)

### New Features

* **android:** 侧边栏全面对齐 web 卡片风格 — 图标 / 头部搜索 / 项目会话列表项 / 空状态 / logo(PNG 资源替换 Canvas)(REQ-051) ([b374a8d](https://github.com/fucheng830/planrla/commit/b374a8d))
* **android:** 桌面端切换入口从标题栏迁移到侧边栏底部(方案 C/位置 5)+ Material Computer 图标替 emoji ([e2bec91](https://github.com/fucheng830/planrla/commit/e2bec91))
* **android:** Kimi 完整回复切分为 stream_delta 流式发送(对齐原生流式 provider 体验) ([a472223](https://github.com/fucheng830/planrla/commit/a472223))

### Bug Fixes

* **android:** ConnectScreen 登录卡片填满宽度,消除窄留白(Archie 之前报的 UI 问题) ([d58e7e0](https://github.com/fucheng830/planrla/commit/d58e7e0))
* **android:** windowSoftInputMode=adjustResize,消除键盘弹出时侧边栏底部空白 ([5380c3b](https://github.com/fucheng830/planrla/commit/5380c3b))
* **android:** 会话标题含 % 切换崩溃 + 会话切换遍历滚动性能 + logo 位置/渐变/状态栏避让多个 fix

## [0.13.0](https://github.com/fucheng830/planrla/compare/v0.12.0...v0.13.0) (2026-08-10)

### New Features

* 多标签页文件查看器 + 文件树迁移到侧边栏 + UI 优化 ([d8ac6cd](https://github.com/fucheng830/planrla/commit/d8ac6cd19c0e4cd99cefb675ab3e156ca6b3645b))
* 扩展面板(Markdown/代码审查/Browser tabs) + 浏览器开箱即用 + 终端样式优化 ([ef88ac4](https://github.com/fucheng830/planrla/commit/ef88ac4919db5f6b5f0b18128862dc8eb90ea6e1))
* 消息级 fork + 侧边栏右键菜单/重命名弹窗 + 复制简化 + 团队同步 ([68a2f27](https://github.com/fucheng830/planrla/commit/68a2f27e42183dbdcf5888389ca421680cbfd257))
* **editor:** 多 tab 编辑器 + 文件树移入 sidebar ([e9070a8](https://github.com/fucheng830/planrla/commit/e9070a85251f46b71303b06b4df23b0c152a2296))
* Electron WebContentsView 内嵌浏览器 + 扩展面板下拉新建 tab ([d15951b](https://github.com/fucheng830/planrla/commit/d15951b56f7c76170d65313207beccd459d41138))
* **settings:** 提问自动继续 — AskUserQuestion 超时自动软拒绝 ([a590847](https://github.com/fucheng830/planrla/commit/a5908470b6d5e2f58c2eacd71de6a317c902070f))
* **sync:** 团队同步 Settings UI + sync routes 修复 ([e5ca61d](https://github.com/fucheng830/planrla/commit/e5ca61d7e35bf166214fff252cc8180cd89269a5))
* VS Code 风格底部终端面板 + 多 tabs ([09eb5b1](https://github.com/fucheng830/planrla/commit/09eb5b15569020a262a637d87f34c93d0516cc59))

### Refactoring

* **sidebar:** footer 布局优化 — 去掉版本号,设置/报告/社区一行平铺 ([2929d4a](https://github.com/fucheng830/planrla/commit/2929d4a8fc9d52a1ae19edba91a8bd8823d03d9a))

## [0.12.0](https://github.com/fucheng830/planrla/compare/v0.11.1...v0.12.0) (2026-08-07)

### New Features

* **providers:** 新增 ZCode (Z.AI) provider — 第 8 个 provider(Z.AI GLM 系,独立 zcode-cli.js 桥)(REQ-050) ([3028f84](https://github.com/fucheng830/planrla/commit/3028f84))
* **providers:** ZCode 注册接线 + 前端 UI 补全(logo / provider 列表 / skills) ([cfb6601](https://github.com/fucheng830/planrla/commit/cfb6601))

## [0.11.1](https://github.com/fucheng830/planrla/compare/v0.11.0...v0.11.1) (2026-08-05)

### Bug Fixes

* **desktop:** 启动主题跟随系统,消除外壳暗色导致的窗口黑边 ([5c78bef](https://github.com/fucheng830/planrla/commit/5c78beff1706a80f89bfbdfb3688c7661d4dd74a))
* **titlebar:** 分隔线移至 overlay 下方,贯通整行不再被系统按钮遮挡 ([513cc25](https://github.com/fucheng830/planrla/commit/513cc25afdd0f4775136bccf75a5cacce642aa2f))

## [0.11.0](https://github.com/fucheng830/planrla/compare/v0.10.0...v0.11.0) (2026-08-03)

### New Features

* **background-tasks:** 后台任务管理面板 — 四类聚合(kanban/a2a/chat/agent Bash)+ 真 kill(SDK stopTask)+ 启发式完成态 (REQ-046) ([3109aaf](https://github.com/fucheng830/planrla/commit/3109aaf))
* **md-editor:** 侧边栏 Markdown 编辑器 — 手动编辑(源码/预览)+ AI 选段改(silent agent ≤5s),对标 Codex (REQ-047) ([48e1818](https://github.com/fucheng830/planrla/commit/48e1818))
* **sessions:** 对话 fork — 从当前对话分支新对话,流式复制 jsonl,原对话零变化,对标 Codex /fork (REQ-049) ([a5e526e](https://github.com/fucheng830/planrla/commit/a5e526e))
* **android:** 聊天空状态文案优化(去大头像 header + Ready/Ctrl+K 搜索提示) ([9792079](https://github.com/fucheng830/planrla/commit/9792079))

### Bug Fixes

* **background-tasks:** sweeper 挂死超时只对 kanban/bash,不误杀 chat/a2a 长对话 (REQ-046) ([b225236](https://github.com/fucheng830/planrla/commit/b225236))
* **sidebar:** 补后台任务面板 UI 入口按钮(原实施漏接) (REQ-046) ([947059f](https://github.com/fucheng830/planrla/commit/947059f))
* **kanban:** 创建任务 404 错误处理 + 模板同步(REQ-048) ([77abec7](https://github.com/fucheng830/planrla/commit/77abec7))

## [0.8.1](https://github.com/fucheng830/planrla/compare/v0.8.0...v0.8.1) (2026-07-09)

### Bug Fixes

* **server:** taskmaster 安装检测 Windows 兼容 ([7372682](https://github.com/fucheng830/planrla/commit/73726828c6bf5648acb13309c489908004a6e2bf))

### Documentation

* **backlog:** 回填 REQ-016 released v0.8.0(L2+L3 MCP 查询+全局搜索) ([6f01709](https://github.com/fucheng830/planrla/commit/6f0170922276bc17cc7d217cc4fe96219742fb6e))
* **release:** v0.8.0 产物回填(exe 238MB zip 338MB r2 live) ([f64ac61](https://github.com/fucheng830/planrla/commit/f64ac619b1a84a9ee43536865867109d55ad31e9))
* **release:** v0.8.0 note(req013 会话重命名 chat mcp) ([b10facf](https://github.com/fucheng830/planrla/commit/b10facfbb9b612788cfc10ae9fa41882374e4c4c))

## [0.8.0](https://github.com/fucheng830/planrla/compare/v0.7.1...v0.8.0) (2026-07-09)

### New Features

* **chat:** /search 命令 + 搜索结果卡片 (REQ-016 L3 B+C) ([76f3be3](https://github.com/fucheng830/planrla/commit/76f3be3eca1f319d2a3a80a837191a2a43f19435))
* **chat:** 加 session reference 格式化纯逻辑 + 测试 (REQ-016) ([3047c33](https://github.com/fucheng830/planrla/commit/3047c33c9352ef96dca5220bbd360cc51c6cae9f))
* **chat:** 加 SessionReferenceChip 组件 (REQ-016) ([4443dd7](https://github.com/fucheng830/planrla/commit/4443dd74477afad58f6e0fb1cd00b766777c1c08))
* **chat:** 加 SessionReferencePicker 组件 (REQ-016) ([d87fa50](https://github.com/fucheng830/planrla/commit/d87fa50949e17c3fa8a1525ca6130e7506dec48e))
* **chat:** 加 useSessionReferences hook (REQ-016) ([843613c](https://github.com/fucheng830/planrla/commit/843613c9ba3c8b42e3a51e8643bcfeaeed6e4fa1))
* **chat:** add /rename command parser and hint formatter ([6ec6bac](https://github.com/fucheng830/planrla/commit/6ec6bac125df81cad9f1d81e7466608c39b0e620))
* **chat:** intercept /rename and inject sessionId hint ([7ae8eee](https://github.com/fucheng830/planrla/commit/7ae8eee89dc17f5be118a7c29ed7fe99eb34b371))
* **chat:** listen for session_renamed to refresh sidebar ([864759f](https://github.com/fucheng830/planrla/commit/864759f359e55e82dd0561f6a1aefc368329616a))
* **chat:** REQ-016 接 pickerAllSessions 跨 project 搜索 ([b66409e](https://github.com/fucheng830/planrla/commit/b66409e2c1809f90250954d4d69abbfec3e00c8d))
* **chat:** REQ-016 用户消息渲染折叠引用块 ([8f8c760](https://github.com/fucheng830/planrla/commit/8f8c7600350e26aaad15bf77bcf6eb6e05fa58c6))
* **chat:** REQ-016 ChatComposer 引用按钮 + chip + Picker 接线 ([f1ffe96](https://github.com/fucheng830/planrla/commit/f1ffe96f866fc1fc6d92f03486beef129628de48))
* **chat:** REQ-016 composer 注入引用 + Ctrl/Cmd+L ([356861d](https://github.com/fucheng830/planrla/commit/356861d43d029aedf008ad4e712dbcf404a52e86))
* **chat:** REQ-027 ① getLanguageFromPath util + 单测 ([4196f70](https://github.com/fucheng830/planrla/commit/4196f70ff2cc134fca5712f5b8250e962f90b55b))
* **chat:** REQ-027 ① ToolDiffViewer 语法高亮(+大diff fallback) ([01e1add](https://github.com/fucheng830/planrla/commit/01e1add1241bbb082afdde605273d55379988131))
* **chat:** REQ-027 ② parsePlanSteps util + 单测 ([3f06a85](https://github.com/fucheng830/planrla/commit/3f06a851944d68610e5f0ff8269d440b3cda3746))
* **chat:** REQ-027 ② PlanDisplay 步骤结构化渲染(checkbox/编号) ([05a9d0a](https://github.com/fucheng830/planrla/commit/05a9d0ad4581c1f48eebbd066b7b08a2252e7e26))
* **chat:** REQ-027 ④ ComposerContext(insertText 注入路径) ([99e556c](https://github.com/fucheng830/planrla/commit/99e556ca724ff7ee16314d07f1ac96252be2e8fd))
* **chat:** REQ-027 ④ diff 行级评论 + 复制为消息(本地 state) ([86f4443](https://github.com/fucheng830/planrla/commit/86f4443474b0c3a98ba1ad1c8c35bea560da154f))
* **i18n:** REQ-016 references 段(en + zh-CN) ([1f79b49](https://github.com/fucheng830/planrla/commit/1f79b491ee8d6cb162d5680f391c2e14a553b5aa))
* **i18n:** REQ-027 ④/② diffComments + plan.steps(en + zh-CN) ([ee6c8bf](https://github.com/fucheng830/planrla/commit/ee6c8bf31afddb7c78a90d7946e2d34986786bd7))
* **mcp:** expose set_session_title tool to agent ([d3c9fbe](https://github.com/fucheng830/planrla/commit/d3c9fbe03e8de192aa96c3c2be8bc80c047062d1))
* **mcp:** session rename service (validate/persist/broadcast) ([648d6db](https://github.com/fucheng830/planrla/commit/648d6dbfc547eda885fa7fdbd284e37da9c4e412))
* **server:** 加 search_conversations 全局搜索 MCP 工具 (REQ-016 L3 A) ([06a6818](https://github.com/fucheng830/planrla/commit/06a68185955bb0e82897a2efbf7d4013015f35cf))
* **server:** 加 session-query MCP server (REQ-016 L2) ([12f2ca3](https://github.com/fucheng830/planrla/commit/12f2ca317ecbc36dcbd4bbf9a163430f6cebb906))
* **server:** 启动注册 session-query MCP 给各 provider (REQ-016 L2) ([8a1bf9f](https://github.com/fucheng830/planrla/commit/8a1bf9f3f1b4c65807760611a99bb01c42b682ec))

### Bug Fixes

* **chat:** REQ-016 chip saveEdit 保留多行 content(按 [role] 标记扫描) ([9c824c6](https://github.com/fucheng830/planrla/commit/9c824c6a635ccf9091814312551228ca868f19dc))
* **chat:** REQ-027 final review 修(④ 行号真实化/去L# + 删 dead i18n key) ([a4a6ed3](https://github.com/fucheng830/planrla/commit/a4a6ed3367e4d7f7e88db3c28e25f6ba66f4e6ae))
* **mcp:** session-rename lint (barrel import + import order) ([bb91406](https://github.com/fucheng830/planrla/commit/bb914068f3c86c7577aa23cd59fe745f081fe937))
* **server:** 跨会话 MCP 改 HTTP 进程内(修 asar spawn 失败) ([20d1aad](https://github.com/fucheng830/planrla/commit/20d1aad04facefb2534d7a389908ab3bff16b6ac))

### Refactoring

* **chat:** 简化 Picker(一步选)+ Chip(标签) (REQ-016 L2) ([8fba0ad](https://github.com/fucheng830/planrla/commit/8fba0adee980bc33352bfaaa148a64694b884cdc))
* **chat:** 简化 sessionReferenceFormat + hook (REQ-016 L2) ([18b79aa](https://github.com/fucheng830/planrla/commit/18b79aa6d03913dd3655c20c3f0fd87024d52c5f))
* **chat:** L2 composer/message/props/i18n 收尾 (REQ-016 L2) ([810b111](https://github.com/fucheng830/planrla/commit/810b111b7e754a2a4468134130e5abab343171b9))

### Documentation

* **backlog:** 清理 backlog(合并主题+REQ-008 核对已实现+Parked 暂搁) ([12062cb](https://github.com/fucheng830/planrla/commit/12062cbf3fa5db7ed28911b82b4ee5c475dd7892))
* **plan:** 写 REQ-016 跨会话引用实施 plan ([867313e](https://github.com/fucheng830/planrla/commit/867313e4b7dfdde9e9f5b22d2cc2bfd8d504fc23))
* **plan:** 写 REQ-016 L2 MCP 查询实施 plan ([7756274](https://github.com/fucheng830/planrla/commit/7756274f6b0e8aec4d912c5d0356e1cc7334c460))
* **plan:** 写 REQ-027 UX 对齐 Codex 渲染层交互实施 plan ([7cd3217](https://github.com/fucheng830/planrla/commit/7cd3217b52e3432455d898f4034ce7ad74f63084))
* **plan:** req013 会话重命名 chat mcp 实施计划 ([29a2f0c](https://github.com/fucheng830/planrla/commit/29a2f0ca2abc81d3430f136587884ef841cfd510))
* **release:** v0.7.1 note (REQ-026 Sessions 按钮去双徽标) ([8b36269](https://github.com/fucheng830/planrla/commit/8b362692ac512d08c5758718e46a636e9dbc358a))
* **spec:** 会话重命名(chat 触发 mcp) ([be394fe](https://github.com/fucheng830/planrla/commit/be394fe1d8c3f6e676602e28066e510ea271aa0f))
* **spec:** 跨会话 @引用+整段历史 L1 设计 (REQ-016) ([d5389c2](https://github.com/fucheng830/planrla/commit/d5389c2aa0c3d38f97f1e1ab3b87b739f5bd64ac))
* **spec:** 写 REQ-016 L2 MCP 定点查询设计(取代 v1 preload) ([dbbbd83](https://github.com/fucheng830/planrla/commit/dbbbd8310689f3209236b76610346af5daf761c9))
* **spec:** 写 REQ-027 UX 对齐 Codex 渲染层交互优化设计 ([7f47cec](https://github.com/fucheng830/planrla/commit/7f47cecc0038620dd57424c533858e9b4133d1b4))

### Maintenance

* **backlog:** 会话重命名(chat mcp)进入实施 ([4b31551](https://github.com/fucheng830/planrla/commit/4b3155146a09240e42a3cf49b9f5536582edee89))
* **backlog:** REQ-027 → review(实施完成+lint fix) ([e1185c2](https://github.com/fucheng830/planrla/commit/e1185c2f3d1f480dd676546014f630854bea9d44))
* **backlog:** req013 验收通过 accepted ([de51ab8](https://github.com/fucheng830/planrla/commit/de51ab8fe1237f26b34a609c2ae35bcd8b932319))

## [0.7.1](https://github.com/fucheng830/planrla/compare/v0.7.0...v0.7.1) (2026-07-07)

### Bug Fixes

* **sidebar:** 去掉 Sessions 按钮 running 徽标,只留 completed 计数 (REQ-026) ([e34ee44](https://github.com/fucheng830/planrla/commit/e34ee444043e16337a35691341aae6da81dfc140))

### Documentation

* **backlog:** 入池 REQ-026(Sessions 按钮去双徽标) ([555de73](https://github.com/fucheng830/planrla/commit/555de73561568f28e2a14b25b22df3e795b0de6d))
* **release:** v0.7.0 note (REQ-024 合并对话/Running + REQ-025 状态 UI 统一) ([ae6c887](https://github.com/fucheng830/planrla/commit/ae6c88714c90665f607e3ef3444020d72e315919))

## [0.7.0](https://github.com/fucheng830/planrla/compare/v0.6.2...v0.7.0) (2026-07-07)

### New Features

* **sidebar:** REQ-024 会话按钮迁移 running emerald 计数徽标 ([89ce020](https://github.com/fucheng830/planrla/commit/89ce0204a29d040cea8097c02da7615e2e43cf0b))
* **sidebar:** REQ-024 会话列表 running 置顶 + emerald 标识 ([71b9b9d](https://github.com/fucheng830/planrla/commit/71b9b9d35371133425148a0ff74355c13f455c2f))
* **sidebar:** REQ-024 搜索结果 running 命中加 emerald 点(不置顶) ([4d9e1aa](https://github.com/fucheng830/planrla/commit/4d9e1aaaadc005228ba1127f4af4785fd9588f15))

### Bug Fixes

* **i18n:** track zh-CN/tasks.json (was gitignored, broke fresh-clone build) ([8fb26c2](https://github.com/fucheng830/planrla/commit/8fb26c26d9863bd03e1829d8689c1e365497cb39))

### Refactoring

* **i18n:** REQ-024 全量统一 conversation→session(spec §5.1) ([5e11690](https://github.com/fucheng830/planrla/commit/5e116904e2f152c263351784ae35a6885ccc6667))
* **shared:** 抽出 SessionTaskStatusBadge 到 shared (REQ-025) ([68e6165](https://github.com/fucheng830/planrla/commit/68e61659e7ba83a85992d0d5cc3055ea1b231467))
* **sidebar:** 顶层 Sessions 列表状态走共享 badge (REQ-025) ([f742107](https://github.com/fucheng830/planrla/commit/f742107eeffd8f96a40c35b250a969486340d077))
* **sidebar:** 搜索结果状态走共享 badge (REQ-025) ([14540c0](https://github.com/fucheng830/planrla/commit/14540c07b17c3301c4c3ce94537dc712eaf7c4a1))
* **sidebar:** 统一 session 行状态视觉,删冗余信号 (REQ-025) ([b33cca5](https://github.com/fucheng830/planrla/commit/b33cca5b5e5b973194118696f29a2ad245c013d5))
* **sidebar:** REQ-024 删除 Running tab(类型+UI+分支+死代码) ([871ef0f](https://github.com/fucheng830/planrla/commit/871ef0fa6264dd1b6e7892dc23a83d739d3ec508))
* **sidebar:** REQ-024 统一 conversations → sessions(类型+i18n+code) ([d8cab49](https://github.com/fucheng830/planrla/commit/d8cab49b7867d1cc370b4567c9f905ad1e708b38))

### Documentation

* **backlog:** 入池 REQ-025(侧边栏状态 UI 统一) ([2925177](https://github.com/fucheng830/planrla/commit/2925177436bca9460bb27c14849947293f2777b2))
* **plan:** 写 REQ-025 sidebar 状态 UI 统一实施 plan ([77e5db9](https://github.com/fucheng830/planrla/commit/77e5db963f99aba5fc3bcbbda0b584183a80fd37))
* **plan:** REQ-024 合并对话/Running sessions 实施计划 ([7f054de](https://github.com/fucheng830/planrla/commit/7f054dedd3bccf67c936ad968f9fea26abc00553))
* **release:** v0.6.2 note (REQ-023 external links + chat badge fix) ([33560e6](https://github.com/fucheng830/planrla/commit/33560e6502e38e4e1080e1253e0ccf03b4910d5a))
* **spec:** 统一 sidebar session 状态 UI (REQ-025) ([8815cab](https://github.com/fucheng830/planrla/commit/8815cabe4255a74a84ccd9c5622a5b5d526c262b))
* **spec:** REQ-024 合并「对话」与 Running sessions 侧边栏视图设计 ([28bdf1d](https://github.com/fucheng830/planrla/commit/28bdf1d6eaf0629519ba312ae0233576219c318f))
* **spec:** REQ-024 修正语言数(11→10实测)+ 补 useSidebarController/Sidebar.tsx 改动 ([5db739a](https://github.com/fucheng830/planrla/commit/5db739a0e56dc09463a44b014da9cf43f88d4e10))

### Maintenance

* **backlog:** REQ-024 plan→review(实施完成+final review 通过) ([f8c8f76](https://github.com/fucheng830/planrla/commit/f8c8f76986ec3873bf8cc06bce6bfc8a791a39cd))

## [0.6.2](https://github.com/fucheng830/planrla/compare/v0.6.1...v0.6.2) (2026-07-06)

### New Features

* **req023:** add isAllowedUrl protocol whitelist + tests ([fa2bbd1](https://github.com/fucheng830/planrla/commit/fa2bbd15f33013c3fdc1cde67976815b6fdd9957))
* **req023:** add selfOrigins/isSelfOrigin + tests ([5ce7b43](https://github.com/fucheng830/planrla/commit/5ce7b438062c3f04c1adc5c4ab4ebf3776c14cce))
* **req023:** intercept external links in main window (system browser) ([59db3ad](https://github.com/fucheng830/planrla/commit/59db3adf21bc6c1152c8c3da862a67f87fef17af))

### Bug Fixes

* **chat:** 权限决策后恢复 sidebar Running 徽章 ([912a48b](https://github.com/fucheng830/planrla/commit/912a48bc1de55e4860ab6b521b941e227cf982f0))
* **chat:** permission_cancelled 后恢复 sidebar Running 徽章 ([a27c71c](https://github.com/fucheng830/planrla/commit/a27c71c16d455366868f5b6af3e533fe27fa0487))

### Documentation

* **backlog:** 标记 REQ-023 验收通过 accepted(待 v0.6.2) ([b9b5162](https://github.com/fucheng830/planrla/commit/b9b51629b2b5304a61879cf4361879dfeef39a93))
* **backlog:** 录入 REQ-019~022(Kanban/A2A/Codex UX/Codex 全特性母) ([bb2cfe5](https://github.com/fucheng830/planrla/commit/bb2cfe5781898e0cf94120df2aac82005eead2e4))
* **backlog:** 录入 REQ-023(桌面端外链系统浏览器打开)+ spec ([f84d705](https://github.com/fucheng830/planrla/commit/f84d7059435f2d585fa05fe3e3cc9dd7b0abc72a))
* **backlog:** mark REQ-011 done (auto-update e2e passed v0.6.0->v0.6.1) ([83743f5](https://github.com/fucheng830/planrla/commit/83743f54f93ed6a2dbe0767385596e7c5fff1113))
* **plan:** 录入 REQ-023 实施计划(外链系统浏览器打开) ([46d0763](https://github.com/fucheng830/planrla/commit/46d0763cf8b03a3c02d43d3feeddae538284e47a))
* **release:** v0.6.1 note (publish-r2 fixes + auto-update test carrier) ([d8d494b](https://github.com/fucheng830/planrla/commit/d8d494b96dcbec1ee66fdd53ee9271791554251f))

## [0.6.1](https://github.com/fucheng830/planrla/compare/v0.6.0...v0.6.1) (2026-07-05)

### Bug Fixes

* **req011:** publish-r2 invokedDirectly detection + use npx wrangler ([3393d55](https://github.com/fucheng830/planrla/commit/3393d55acf7279fc6f790fc8eeccb7cad80bbda6))
* **req011:** publish-r2 skip large files >300MiB with warning (wrangler limit) ([65dbfaa](https://github.com/fucheng830/planrla/commit/65dbfaa12efc5f942a9636fa7da6ef8b1bc1505d))

### Documentation

* **release:** v0.6.0 note + REQ-011 released ([4e4105c](https://github.com/fucheng830/planrla/commit/4e4105c8e3c2777e4e59ad8dcaaffd14ef1830cb))

## [0.6.0](https://github.com/fucheng830/planrla/compare/v0.5.0...v0.6.0) (2026-07-05)

### New Features

* **req011:** add UpdaterState type and window.updater declaration ([224158c](https://github.com/fucheng830/planrla/commit/224158c12f601978519eb189091a3123d2bb9f83))
* **req011:** main-side electron-updater module ([c849fb2](https://github.com/fucheng830/planrla/commit/c849fb294693f13ba0ef36b03ed81eb5a6068ec9))
* **req011:** mount UpdateNotification + Settings about section ([915aa77](https://github.com/fucheng830/planrla/commit/915aa77fffafecdd170a6a8126988aa7d7c99264))
* **req011:** publish-r2 script (wrangler upload latest.yml + exe + zip + blockmap) ([497fde8](https://github.com/fucheng830/planrla/commit/497fde8abf692b79644c9d37402315d8416ca03e))
* **req011:** update notification UI component ([1867710](https://github.com/fucheng830/planrla/commit/1867710573a4fd653a4533dcec29551abba2d911))
* **req011:** useAutoUpdater hook ([182024a](https://github.com/fucheng830/planrla/commit/182024a21b2e1fd09a8591f41e1c914929d72583))
* **req011:** wire auto-updater IPC bridge (main + preload + updater) ([b57f195](https://github.com/fucheng830/planrla/commit/b57f195702b2fba79e21b2848f6cab409cc32e29))

### Documentation

* **backlog:** mark REQ-011 doing (Tasks 1-8 merged, Task 9 R2 pending) ([69926eb](https://github.com/fucheng830/planrla/commit/69926eb42b6b47daa1056c7a242d6725991df3e4))
* **release:** v0.5.0 note + REQ-017/018 released ([4fd3dda](https://github.com/fucheng830/planrla/commit/4fd3dda6d4a779d3664e74cf7a0311597fd547ea))
* **req011:** publish:update script + release-checklist R2 step + NOMAD→PLANRLA rename ([bfecb8f](https://github.com/fucheng830/planrla/commit/bfecb8f14352c373e28ea56533b434f4219cb2a3))

### Maintenance

* **scripts:** auto-sync native ABI via prescripts (no more manual sync:node/electron) ([f308744](https://github.com/fucheng830/planrla/commit/f308744c7b6e74a9e8f6488d746bcc59744b16d4))

## [0.5.0](https://github.com/fucheng830/planrla/compare/v0.4.1...v0.5.0) (2026-07-05)

### New Features

* **docker:** linux headless server image ([36bf31f](https://github.com/fucheng830/planrla/commit/36bf31fd41f5e3be928686f02db32263b4d8d799))
* i18n extraction pass + Android UI fixes + cloud device management ([7716098](https://github.com/fucheng830/planrla/commit/7716098a4817a11b4c67fc1cadec302aededbc8a))

### Documentation

* **backlog:** add REQ-014 new-req entry and REQ-009 first slice ([e329c00](https://github.com/fucheng830/planrla/commit/e329c0001c466b85ae069ef75bf4d6ceb9100b38))
* **backlog:** add REQ-015/REQ-016 cross-session context share + L1 design draft ([f2f6a9d](https://github.com/fucheng830/planrla/commit/f2f6a9d08b1062fec15e1fd71460ba51625314de))
* **backlog:** mark req-003/004 released m2 c/d covered ([9d5f25d](https://github.com/fucheng830/planrla/commit/9d5f25d120976607b97a2ed98e02c5c4b2f3dc88))

### Maintenance

* ignore android verification screenshots ([63c5dd6](https://github.com/fucheng830/planrla/commit/63c5dd6ae53ded78b72f1d37d13a915cb2eab96c))

## [0.4.0](https://github.com/fucheng830/planrla/compare/v0.3.0...v0.4.0) (2026-07-03)

### New Features

* **files:** api.getFiles accepts dir parameter ([b472a05](https://github.com/fucheng830/planrla/commit/b472a0570ea0887e1e714a8d02c7d8efab54ae81))
* **files:** dir cache ttl pure fns ([9ef8121](https://github.com/fucheng830/planrla/commit/9ef8121e6fe92b0c5d7816c1136747f6156c8d98))
* **files:** error polish smoke ready manual checklist ([a0a2d30](https://github.com/fucheng830/planrla/commit/a0a2d30af4ebe9e70dbccc8a2c1e9fb68d928c75))
* **files:** file tree list react-window virtualization ([09282cc](https://github.com/fucheng830/planrla/commit/09282cc78f4774aa34c2bd108929329686e0d7fb))
* **files:** flatten visible nodes pure fn ([dc56683](https://github.com/fucheng830/planrla/commit/dc566832a6a17a647853adf50424c0d3477724b0))
* **files:** incremental single-level scan with dir query ([cd3e8b6](https://github.com/fucheng830/planrla/commit/cd3e8b6a9c9c384a3619d6b12dbe177487007b3e))
* **files:** search adapts to incremental cached dirs ([5f1f730](https://github.com/fucheng830/planrla/commit/5f1f7302ae88602ce1cdf9bdc7e20812a7654b1a))
* **files:** useFileTreeData incremental lazy load and cache ([7995f3e](https://github.com/fucheng830/planrla/commit/7995f3ecf7e4535957b9075250c6a2d560fde833))
* **files:** wire incremental data flatten virtualized list ([92ce10c](https://github.com/fucheng830/planrla/commit/92ce10c991457577566df4b0a7cf6ff0a4df0ff0))

### Bug Fixes

* **cli:** disable startup update check for private package ([a91f3df](https://github.com/fucheng830/planrla/commit/a91f3dfe06a1eadc4ab50f0ee20a7ecea745a231))
* **files:** path to dir key boundary and case ([bced290](https://github.com/fucheng830/planrla/commit/bced29013172e4c7b35a2f9f9820ff7c911f5149))

### Refactoring

* **files:** file tree node single-row no recursion ([28eaeb5](https://github.com/fucheng830/planrla/commit/28eaeb5d5619ad62332bc563df44d576a899be0f))

### Maintenance

* **files:** add react-window for virtualization ([8118954](https://github.com/fucheng830/planrla/commit/81189545b124c13247a1e1768ceabf34632159ea))

## [0.3.0](https://github.com/fucheng830/planrla/compare/v0.2.0...v0.3.0) (2026-07-03)

### New Features

* **defaults:** configurable default model per provider ([7b7fd0c](https://github.com/fucheng830/planrla/commit/7b7fd0c0fd167fb2309731c9ed772f847c0133a0))
* **defaults:** new session uses global default permission mode ([9b96b12](https://github.com/fucheng830/planrla/commit/9b96b12fa9d7cecb3082db1e1d21e08f326f256c))
* **defaults:** one-time ack before default unrestricted permissions ([3882f14](https://github.com/fucheng830/planrla/commit/3882f1402c8a63edc1bf3be8a356d621c731c443))
* **defaults:** permission default fns + extend permissionmode with yolo ([6a9f886](https://github.com/fucheng830/planrla/commit/6a9f8862ff73694fe172bc454b6839fa1c58866c))
* **defaults:** settings ui for default permission/model + yolo badge ([57c3943](https://github.com/fucheng830/planrla/commit/57c3943940e313fc746af3168665c020f7091c03))
* **desktop:** mount title bar at app root ([87c447e](https://github.com/fucheng830/planrla/commit/87c447e87904592cae9b00c6781473b014dfe4c2))
* **desktop:** self-drawn title bar container ([a2747df](https://github.com/fucheng830/planrla/commit/a2747df52d74f9a4d6ce1cf0192690aa374c5082))
* **desktop:** theme cache + title bar overlay chrome ([336777d](https://github.com/fucheng830/planrla/commit/336777dda96df7fb30a679db23ad868e4565aac8))
* **i18n:** detect system language on first launch ([89a4275](https://github.com/fucheng830/planrla/commit/89a4275561f0c0618f02f29590a413094559918a))
* **i18n:** register fr + match region-less language codes ([0e3cc62](https://github.com/fucheng830/planrla/commit/0e3cc625574ad88646e8d0080ea2f20d9b0edaa7))
* **landing:** astro project skeleton (independent package.json) ([a98c109](https://github.com/fucheng830/planrla/commit/a98c109281644239335ea5fb6cc2350723d2e7f7))
* **landing:** changelog section (build-time fetch github releases) ([3908cc3](https://github.com/fucheng830/planrla/commit/3908cc36326f441ace953562ebe8e2dfbde08327))
* **landing:** download section linking github releases ([d084089](https://github.com/fucheng830/planrla/commit/d0840892ff13950efcd48604b7a7901aba09f480))
* **landing:** features section (4 cards, responsive grid) ([a1d9eaa](https://github.com/fucheng830/planrla/commit/a1d9eaabd95c9c3e78086c06260a11da6a0e256f))
* **landing:** finalize index title + assemble all sections ([a300c0a](https://github.com/fucheng830/planrla/commit/a300c0abcccbfe0555d27ea67847b458df9c324c))
* **landing:** gen-feed script + static fallback for release feed ([3b8fc20](https://github.com/fucheng830/planrla/commit/3b8fc2005b1453ec8195081a61ca16a62f3fbc3c))
* **landing:** hero section with CTAs + provider chips ([b4d446e](https://github.com/fucheng830/planrla/commit/b4d446ed8840486a1675d4f4c744d81357843a66))
* **landing:** nav + footer chrome components ([7721fd9](https://github.com/fucheng830/planrla/commit/7721fd990e3d47c1db5d1bdc493aac9b1818609c))
* **landing:** release normalize pure fns + tests ([22e3fc4](https://github.com/fucheng830/planrla/commit/22e3fc461dd9052249b344eb04e516270b13a218))
* **process:** release lifecycle SOP + single-track versioning ([22c2622](https://github.com/fucheng830/planrla/commit/22c262205331fa72b11f3a0185c1825409e0df82))
* **theme:** appearance tab uses theme mode selector + i18n ([91c0b4b](https://github.com/fucheng830/planrla/commit/91c0b4ba7c3f07bd5425520615799ed8a737eb75))
* **theme:** theme mode pure fns (system/light/dark) ([9c79c89](https://github.com/fucheng830/planrla/commit/9c79c89cbb892a4a7752d724227ede9a03ad394f))
* **theme:** theme mode selector segmented control ([2e1692e](https://github.com/fucheng830/planrla/commit/2e1692eaa11b72fdd5a0cef498c840cb7201a722))
* **theme:** three-state context (system/light/dark) ([0746fe0](https://github.com/fucheng830/planrla/commit/0746fe0075cefb2d1a60504f75cfa9859da95bb7))

### Bug Fixes

* **defaults:** catalog reconcile does not pollute provider-model when unset ([4e16fc9](https://github.com/fucheng830/planrla/commit/4e16fc93c3fe45fd7fddc12aa740498645767654))
* **gemini:** align permission modes with cli (default/yolo) ([09697cd](https://github.com/fucheng830/planrla/commit/09697cd7424bcd7e59745032a22146bbd57ff68d))
* **landing:** align STATIC_FALLBACK body with latest.json + correct gen-feed comment ([9236539](https://github.com/fucheng830/planrla/commit/9236539c96a7f1c63fbf076d2d2e59b8514564ac))
* **landing:** features icon symbol (local) + card-icon aria-hidden ([d25245c](https://github.com/fucheng830/planrla/commit/d25245cec53f8a7d51ead8be2a70130368f9a5b9))
* **req010:** skip restartRequired toast in packaged desktop ([8026075](https://github.com/fucheng830/planrla/commit/80260757b6c8da818d72a4f88a5a39364f813471))

### Performance

* **projects:** pure fn to group batched session rows by project ([e7ff15b](https://github.com/fucheng830/planrla/commit/e7ff15b10fa73b9f2aa30f04a1c413c2b7a74b01))
* **projects:** replace N+1 session query with batched SQL ([c052fc9](https://github.com/fucheng830/planrla/commit/c052fc9520685a89c3a1174fad3ecd793f2657b7))
* **projects:** skip inline sync on read path (sync only via ?sync=1) ([0ec919b](https://github.com/fucheng830/planrla/commit/0ec919be41ff60b28ae2d3bd4da3cd9346f8777f))
* **projects:** wire refresh to ?sync=1 + grouping edge-case test (review) ([ad3dc37](https://github.com/fucheng830/planrla/commit/ad3dc37d28488506467e3ea5eb9ab69891b4c436))
* **sessions:** batched first-page sessions SQL via window functions ([6ce5512](https://github.com/fucheng830/planrla/commit/6ce5512761089c9f7643b3a235c2a779832d2b27))

### Documentation

* file tree incremental implementation plan ([c268480](https://github.com/fucheng830/planrla/commit/c268480387c4e0e49f02cc055b9fa7fded018be4))
* file tree incremental loading design spec ([2abc2f5](https://github.com/fucheng830/planrla/commit/2abc2f5cab31924f0362886b1886386c4971244c))
* **landing:** landing page design spec + ignore .superpowers/ ([8c70b05](https://github.com/fucheng830/planrla/commit/8c70b05877f138d0f28908c34fade03ed474486e))
* **landing:** landing page implementation plan (11 tasks) ([6aefb47](https://github.com/fucheng830/planrla/commit/6aefb477b247b0d1dfc85ad5154b0b272403e530))
* **landing:** sync plan with STATIC_FALLBACK body + Features icon fix ([c8cd963](https://github.com/fucheng830/planrla/commit/c8cd96387a9826607b32d237cb8e442525357b5f))
* **plan:** sidebar open perf implementation plan (5 tasks, TDD) ([2a45bcf](https://github.com/fucheng830/planrla/commit/2a45bcfdf4a5fe789e5daf89b051d993d1928c0b))
* **plan:** tick + archive desktop-experience-defaults plan ([8fb746b](https://github.com/fucheng830/planrla/commit/8fb746bc5b2a2570660c93da2a9b7200e4c6c8a7)), closes [#1](https://github.com/fucheng830/planrla/issues/1)
* **req010:** spec for restartRequired toast fix ([004714f](https://github.com/fucheng830/planrla/commit/004714febda8ceb9c8ade6bf5ed2756e07a1b35a))
* **roadmap:** redirect P1 session-list item to projects-perf (verified) ([532e96f](https://github.com/fucheng830/planrla/commit/532e96f3e34f0585329eb6732d5cd583b18f2df7))
* **spec:** sidebar open perf — projects endpoint (inline sync + N+1) ([e46d0af](https://github.com/fucheng830/planrla/commit/e46d0afc3115e3f69da8eb1309c04f98541d499f))

### Maintenance

* **i18n:** drop orphaned appearance-settings dark-mode keys ([1644ead](https://github.com/fucheng830/planrla/commit/1644ead6baaf95c9789ce26651ea0fa775fef626))
* **landing:** add @astrojs/check + typescript as devdeps ([c72bdd2](https://github.com/fucheng830/planrla/commit/c72bdd2ad0b34acc2a77913d4a3de222c9cc3390))

### Tests

* **landing:** feed schema validation script ([2c08a3a](https://github.com/fucheng830/planrla/commit/2c08a3ad5309c3405fc25bd46335b3c723066108))

# Changelog

Release notes are distributed through the commercial update feed configured by NOMAD_UPDATE_CHECK_URL.

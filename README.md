# 挚爱 (Amour)

全栈项目，包含后台管理系统与前台展示。

## 项目结构

```
amour/
├── amour-springboot/    # 后端 (Spring Boot)
│   ├── amour-web/       # 前台入口 & 启动模块
│   ├── amour-admin/     # 后台管理
│   ├── amour-common/    # 公共模块
│   └── pom.xml          # 父 POM
├── amour-vue3/          # 前端 (Vue 3 + Vite)
└── README.md
```

## 技术栈

**后端**

- Spring Boot 2.6.3 / Java 8 / Maven
- MyBatis Plus — ORM
- Sa-Token + Redis — 认证与权限
- MySQL — 数据库
- 阿里云 OSS — 文件存储
- Lombok / Guava / Hutool — 工具库

**前端**

- Vue 3 + Vite
- Element Plus + Tailwind CSS
- Vue Router

## 快速开始

### 后端

```bash
cd amour-springboot

# 启动（默认 dev 环境，端口 8080）
./mvnw -pl amour-web spring-boot:run -DskipTests
```

激活 `application-prod.yml`，需要配置可用的 MySQL 和 Redis 连接。

### 前端

```bash
cd amour-vue3

npm install
npm run dev
```

Vite 开发服务器默认将 `/api` 请求代理到 `http://localhost:8080`，去掉 `/api` 前缀后转发给后端。可通过环境变量 `VITE_DEV_API_TARGET` 修改代理目标。

### 生产打包

```bash
# 后端
cd amour-springboot
./mvnw -pl amour-web clean package -DskipTests

# 前端
cd amour-vue3
npm run build
```

前端 `dist` 目录部署到 Nginx，参考 `amour-vue3/deploy/nginx/default.conf`。

## 情侣空间销毁与留档恢复

创建者可以在**另一半尚未加入**时销毁并清空自己的情侣空间；销毁后空间对普通用户完全不可见、
不可访问，平台管理员可以从留档恢复。

### 规则

- 只有空间**创建者**可以发起，且服务端以数据库成员关系与成员历史判断「另一半尚未加入」，
  不信任前端传参；
- 「另一半尚未加入」不能只看当前有效成员数：**另一半曾加入后又退出**的空间会返回 `20102`，
  这类空间不是单人空间，不得为了通过校验而改写成员历史；
- 另一半已加入时接口拒绝并返回 `20094`，非创建者返回 `20093`，状态不允许返回 `20095`；
- `POST /space/destroy` 的请求体可选：`{ spaceId?, expectedRevision? }`。带上后服务端会校验
  「请求发起时展示的空间」与「当前推导出的目标空间」一致，不一致返回 `20103` 并拒绝整笔操作，
  避免延迟到达的旧请求误操作用户随后创建的新空间；不带则保持旧客户端语义；
- 销毁**不做物理删除**：空间标记为 `couple_space.status = 6`，成员关系标记为已退出，
  完整快照写入 `couple_space_archive`；重复提交按幂等返回同一份结果；
- 销毁后普通用户的 `/space/status` 返回 `data=null`，内容接口、邀请接口与公开广场都不再返回该空间；
  旧邀请链接预览会明确提示「空间已被创建者销毁，邀请已失效」，且不再回显空间简介 / 封面；
- 管理员从留档恢复需要 `admin:space:restore` 权限，必须填写原因并写审计
  （`SPACE_ARCHIVE_RESTORE`）；成员已加入其它未销毁空间、成员账号已被删除 / 禁用、
  或存在更新的留档轮次等冲突会返回 `20100` 并拒绝整笔恢复，不覆盖现存数据；
- 恢复后空间回到「等待绑定」并保持私密，由创建者重新邀请另一半，不会自动重新公开；
- 图片资源只在快照中保留 URL 引用，销毁不会触发对象存储删除，恢复后仍可按原引用访问。

### 接口

| 端 | 接口 | 说明 |
| --- | --- | --- |
| Web / 小程序 | `POST /space/destroy` | 创建者销毁；可选请求体 `{ spaceId, expectedRevision }`，身份始终由登录态推导 |
| 管理控制台 | `POST /admin/space/archive/list` | 查询留档分页（`admin:space:query`） |
| 管理控制台 | `POST /admin/space/archive/detail` | 留档详情、完整性与冲突（`admin:space:query`） |
| 管理控制台 | `POST /admin/space/archive/restore` | 从留档恢复，必须填原因（`admin:space:restore`） |

### 错误码

| 错误码 | 含义 |
| --- | --- |
| `20093` | 只有情侣空间创建者才能销毁空间 |
| `20094` | 另一半已加入情侣空间，不能再销毁 |
| `20095` | 只有等待另一半加入的空间才能销毁 |
| `20096` | 情侣空间已销毁，只有管理员可以从留档恢复 |
| `20100` | 恢复冲突：空间或成员数据与留档不一致 |
| `20101` | 恢复失败：留档中的部分数据已不存在 |
| `20102` | 另一半曾加入过该情侣空间，不能按「尚未加入」销毁 |
| `20103` | 销毁目标已变化，请刷新空间状态后重试 |

### 数据库迁移（部署必做）

应用启动**不会**自动执行增量迁移。全新数据库直接使用
`amour-springboot/amour-web/src/main/resources/db/amour_platform_v2_schema.sql`；
已上线的库按 `amour-springboot/amour-web/src/main/resources/db/migrations/` 下的
文件名顺序手工执行增量脚本：

```bash
cd amour-springboot/amour-web/src/main/resources/db/migrations

# MySQL 生产库：按文件名顺序执行
mysql -h <host> -u <user> -p amour < 20261114_space_review_item_decision_mysql.sql
mysql -h <host> -u <user> -p amour < 20261114_story_photo_global_sort_mysql.sql
mysql -h <host> -u <user> -p amour < 20261117_page_view_client_type_mysql.sql
mysql -h <host> -u <user> -p amour < 20261118_space_destroy_archive_mysql.sql
mysql -h <host> -u <user> -p amour < 20261119_space_destroy_governance_mysql.sql
mysql -h <host> -u <user> -p amour < 20261206_space_plaza_sort_priority_mysql.sql
mysql -h <host> -u <user> -p amour < 20261210_photo_note_images_mysql.sql

# SQLite（本地 / 单机部署）：按文件名顺序执行
sqlite3 /path/to/amour.db < 20261114_space_review_item_decision_sqlite.sql
sqlite3 /path/to/amour.db < 20261114_story_photo_global_sort_sqlite.sql
sqlite3 /path/to/amour.db < 20261117_page_view_client_type_sqlite.sql
sqlite3 /path/to/amour.db < 20261118_space_destroy_archive_sqlite.sql
sqlite3 /path/to/amour.db < 20261119_space_destroy_governance_sqlite.sql
sqlite3 /path/to/amour.db < 20261206_space_plaza_sort_priority_sqlite.sql
sqlite3 /path/to/amour.db < 20261210_photo_note_images_sqlite.sql
sqlite3 /path/to/amour.db < 20261217_request_operation_log_sqlite.sql
```

- `20261114_space_review_item_decision_*`：审核项增加 `reject_reason`、`handled_by`、`handled_at`。
- `20261114_story_photo_global_sort_*`：故事与照片增加 `global_sort_order`，按原列表顺序回填。
- `20261117_page_view_client_type_*`：页面浏览事件增加 `client_type`（默认 `web`）与渠道聚合索引。
- `20261118_space_destroy_archive_*`：`couple_space` 增加 `destroyed_at`，新增 `couple_space_archive` 留档表。
- `20261119_space_destroy_governance_*`：不新增表或字段，只治理孤儿成员、半完成解绑空间与失效邀请。
- `20261206_space_plaza_sort_priority_*`：`couple_space` 增加
  `plaza_sort_priority INT NOT NULL DEFAULT 0`，用于恋爱广场人工排序；
  数字越大越靠前，0 表示按原有的 `public_at DESC、id DESC` 排序。
  历史数据全部回填为 0，不改变原相对顺序。
- `20261210_photo_note_images_*`：新增 `photo_image` 图片集合表
  （`photo_id`、`space_id`、`url`、`sort_order`、`create_time`、`update_time`，
  索引 `(photo_id, sort_order)` 与 `(space_id)`），相册从「一条记录一张图」升级为
  「一条笔记 + 多张图片」的小红书式笔记；`sort_order = 0` 即封面。
  脚本会把每条未删除且 `url` 非空的旧 `photo` 行回填成 `sort_order = 0` 的单图笔记，
  因此旧数据迁移后读出来仍是原来那张图。
  - `photo.url` 保留，语义降级为「笔记封面派生值 = `images[0]`」，广场最新摘要、
    后台列表、归档与审核快照继续按它读取；
  - `photo_image` 不加 `is_deleted`，保存时按 `photo_id` 整组替换（先删后插），
    因为除笔记本身外没有任何按 id 引用这些图片的地方；媒体文件不物理删除
    （仓库当前没有媒体 GC 服务，保持既有策略）；
  - `photo_image.space_id` 由服务端从笔记行写入，不接受客户端传值，
    因此不能靠传入 `spaceId` 或伪造图片 URL 绕过空间权限；
  - 图集上限 9 张、下限 1 张，超出返回 `10001`「相册最多 9 张图片」；
  - 笔记计数（空间照片数、广场照片数、后台统计、分页 total）一律按 `photo` 行统计，
    多图笔记不会被重复计数；
  - SQLite / MySQL 脚本都做了幂等处理（`IF NOT EXISTS` / `information_schema` 存在性检查
    + 回填 `NOT EXISTS` 去重），可安全重跑。
- `20261217_request_operation_log_sqlite.sql`：新增请求操作日志表
  `request_operation_log`（14 列，记录 traceId、请求端、方法、路径、状态码、业务错误码、
  用户、脱敏后的请求/响应摘要、IP、耗时、异常摘要与时间）及 6 个查询索引。
  **仅有 SQLite 版本**，没有 MySQL 脚本；脚本用 `CREATE TABLE/INDEX IF NOT EXISTS`，
  可重复执行，不改动任何业务表与既有数据。全新库直接用全量 schema（已包含该表）。
  设计与采集口径见 [`docs/request-operation-log.md`](docs/request-operation-log.md)。
- SQLite 不支持 `ADD COLUMN IF NOT EXISTS`，重复执行会报 duplicate column，属预期且发生在
  任何写操作之前；执行前建议用 SQLite Backup API 备份（能正确处理 WAL）：
  `sqlite3 amour.db ".backup 'amour-before-migrations.db'"`。
- MySQL 脚本中的加列 / 建索引语句通过 `information_schema` 做存在性检查，可安全重跑；
  执行前仍建议备份 `couple_space` 等目标表。
- 微信首登新用户的默认头像取自 `platform_config` 表的 `default_avatar`（`value_type=image`），
  值需以 `http(s)://` 或 `/` 开头、不含空白且不超过 500 字符，否则按未配置处理；
  全新库不自带该行，未配置时新用户头像为空，小程序展示首字母 / ♥ 占位，不影响注册登录。
  可在管理控制台「平台配置」维护（对应 `amour-vue3/src/pages/admin/AdminDictManage.vue`）。

## 恋爱广场排序

管理控制台「情侣空间管理 → 广场排序」用于调整已公开空间在恋爱广场中的展示顺序。

- 列表和写入统一以 `couple_space.status = 1 AND visibility = 1` 为准，按
  `plaza_sort_priority DESC、public_at DESC、id DESC` 排序，排序在数据库分页前完成；
- 读取使用 `admin:space:query`，写接口必须使用独立的 `admin:space:plaza-order`，
  查询权限不能用于写入；只读管理员只能查看，不能保存或恢复默认值；
- 优先级范围 `0-999999`，数字越大越靠前；恢复默认值会把当前所有公开空间的优先级重置为 0；
- 更新时在 SQL 条件中再次校验空间仍公开且状态正常，任何一条不满足会整笔回滚并返回
  `20115`；成功后写入 `SPACE_PLAZA_ORDER_UPDATE` / `SPACE_PLAZA_ORDER_RESET` 审计；
- 空间转私密、冻结或解绑后从广场消失，但其 `plaza_sort_priority` 保留；同一条空间
  重新公开后会恢复原优先级；
- Web 恋爱广场与小程序均直接消费 `POST /gallery/spaces` 的返回顺序，无需前端二次排序。

| 接口 | 说明 |
| --- | --- |
| `POST /admin/space/plaza-order/list` | 按广场实际顺序分页（`admin:space:query`） |
| `POST /admin/space/plaza-order/update` | 批量保存优先级（`admin:space:plaza-order`） |
| `POST /admin/space/plaza-order/reset` | 全部恢复默认值 0（`admin:space:plaza-order`） |

| 错误码 | 含义 |
| --- | --- |
| `20114` | 排序值不是 0-999999 的整数 |
| `20115` | 部分空间已不再公开或状态已变化，请刷新后重试 |

## 恋爱广场开关

恋爱广场模块总开关，用于在 Web 端与小程序端同时隐藏入口并下线公开访问，不影响已有内容与排序数据。

- **配置存储**：`platform_config` 表的 `frontend.plaza_enabled` 配置键，取值为 `'1'`（开启）或
  `'0'`（关闭），`value_type=number`；配置行缺失、值为空或非法时一律按开启处理，避免配置未初始化时误关广场；
- 无新增数据库迁移脚本：首次在管理台保存时由后端 upsert 创建完整配置行
  （`config_name=恋爱广场开关`、`value_type=number`、`sort_order=60`），保存成功后服务端立即失效开关缓存；
- 服务端读取带 60 秒进程内缓存；查询异常时沿用上次缓存值（初始默认开启），不会因数据库抖动误判开关；
- **行为口径**：关闭 = 入口隐藏 + 模块下线 + 落点改道。Web 导航与页面内的「恋爱广场」入口隐藏，
  未登录访客进入首页或访问 `/plaza`、`/plaza/:spaceId` 等路径直接跳转登录页（已登录用户访问
  `/plaza*` 回到首页，无空间时展示关闭提示），公开接口返回 `20117`；小程序底部隐藏广场 Tab，
  冷启动入口（未登录 / 无空间 / 状态异常）改落「我的」，直接访问广场页与公开详情页同样改道「我的」；
  重新开启后两端入口与公开访问恢复，`plaza_sort_priority` 等既有数据不受影响；
- **管理入口**：Web 管理台「空间管理 → 恋爱广场开关」；小程序管理台「空间管理」页的开关卡片。

| 接口 | 说明 |
| --- | --- |
| `POST /gallery/switch` | 匿名查询当前开关，返回 `{ enabled }` |
| `POST /admin/space/plaza-switch/query` | 后台查询开关状态（`admin:space:query`） |
| `POST /admin/space/plaza-switch/update` | 后台调整开关（`admin:space:plaza-switch`），写 `PLAZA_SWITCH_UPDATE` 审计 |

| 错误码 | 含义 |
| --- | --- |
| `20117` | 恋爱广场已关闭 |


## 请求操作日志

所有进入后端的 HTTP 请求（Web 端与微信小程序端）会在响应完成后写入 SQLite 表
`request_operation_log`：`trace_id`（复用现有 `TraceIdFilter` / `TraceContext` 的 MDC
链路 ID）、`client_type`（`X-Client-Type`，`web` / `miniprogram` / `unknown`）、
方法、路径、状态码、业务错误码、用户、脱敏并截断的请求/响应摘要、客户端 IP、耗时、
异常摘要与写入时间。写入使用独立连接、不参与业务事务，写失败只告警不影响业务响应；
`OPTIONS` 预检请求不记录。

- 过滤器、采集规则、字段含义、索引与风险见
  [`docs/request-operation-log.md`](docs/request-operation-log.md)。
- 管理控制台只读查询（筛选、分页、详情）见
  [`docs/admin-operation-log.md`](docs/admin-operation-log.md)。
- 存量库需执行 `amour-springboot/amour-web/src/main/resources/db/migrations/20261217_request_operation_log_sqlite.sql`
  （仅 SQLite 版本，可重复执行；全新库用全量 schema 已含该表）。

## 访问渠道统计

管理控制台「平台活跃度」按渠道（Web 网页端 / 微信小程序端）统计 PV / UV。
渠道字段、采集口径与数据库迁移步骤见
[`docs/analytics-client-type.md`](docs/analytics-client-type.md)。

## 安全

登录密码使用 RSA-OAEP 挑战加密。生产多实例部署时需通过环境变量 `LOGIN_RSA_PUBLIC_KEY` 和 `LOGIN_RSA_PRIVATE_KEY` 配置统一密钥对，否则应用启动时会自动生成临时密钥。

## 页面展示

### 首页

![](https://chengliuxiang.oss-cn-hangzhou.aliyuncs.com/amour/amour-index1.png)

![](https://chengliuxiang.oss-cn-hangzhou.aliyuncs.com/amour/amour-index2.png)

### 我们的故事

![](https://chengliuxiang.oss-cn-hangzhou.aliyuncs.com/amour/amour-story.png)

### 留言板

![](https://chengliuxiang.oss-cn-hangzhou.aliyuncs.com/amour/amour-message.png)

### 相册

![](https://chengliuxiang.oss-cn-hangzhou.aliyuncs.com/amour/amour-photo.png)

### 纪念日

![](https://chengliuxiang.oss-cn-hangzhou.aliyuncs.com/amour/amour-anniversary.png)

### 管理控制台

![](https://chengliuxiang.oss-cn-hangzhou.aliyuncs.com/amour/amour-admin.png)


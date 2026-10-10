# 转测管理系统 — 系统说明文档

> 更新日期：2026-10-09 · 版本：Demo v0.1（无用户/权限体系）
> 原始需求与决策记录见 `docs/requirements.md`（注意：执行/转测的部分细节已按后续迭代演进，以本文档为准）。

## 1. 系统定位

转测管理系统用于管理"需求/问题单 → 用例 → 执行 → 转测"的完整流程：

1. 在**版本管理**中维护 版本 → 迭代 → B版本 三层计划结构，B版本携带转测时间；
2. 在**服务**中维护 服务 → 微服务（代码仓链接） 两层结构；
3. 在**需求/问题单**中登记单据（自动归属当前选中的服务+版本），挂载 YAML 用例并完成评审；
4. 为每个 服务+版本 关联一份**验证数据脚本**（init_data.sql），作为用例执行的基础数据；
5. 对单据发起**执行**：其下所有评审通过的用例进入后台队列，串行调用 Python 脚本在目标环境（SSH）上运行；
6. 在**转测信息**页按 B版本转测时间查看时间轴，总览各单据的用例通过进度。

## 2. 技术栈与目录结构

| 端 | 技术 | 端口 |
|---|---|---|
| 前端 | React 18 + Vite + TypeScript + Ant Design 5 + axios + react-router | 5173 |
| 后端 | Node.js + Express + TypeScript + better-sqlite3（WAL）+ multer | 3001 |
| 执行器 | Python 占位脚本 `scripts/mock_runner.py`，由后端队列串行调用 | — |

```
zhuanCe/
├── client/                 # 前端
│   └── src/
│       ├── App.tsx         # 布局（左侧深色菜单）+ 路由 + 服务/版本切换条
│       ├── serviceContext.tsx  # 全局 当前服务/当前版本 上下文
│       ├── api.ts          # axios 封装与类型定义
│       ├── components/VerificationScriptButton.tsx  # 验证数据上传/查看/删除按钮
│       └── pages/          # Timeline(转测信息) / Releases / Services / Items(需求+问题单)
├── server/                 # 后端
│   ├── src/db.ts           # 建表 + 轻量迁移（ensureColumn 等）
│   ├── src/index.ts        # 全部 REST 接口
│   ├── src/runner.ts       # 执行队列（并发 1，spawn Python）
│   ├── src/paths.ts        # 数据目录定义
│   └── data/               # SQLite 库 + 上传文件 + 验证数据脚本（删除该目录即重置全部数据）
└── scripts/
    ├── mock_runner.py      # 当前使用的占位执行脚本
    └── fake_runner.py      # 早期占位脚本（已不使用）
```

## 3. 启动方式

```bash
# 后端（无热重载，改代码需重启）
cd server && npm install && npx tsx src/index.ts

# 前端（另开终端）
cd client && npm install && npm run dev
```

打开 http://localhost:5173 ，默认进入「转测信息」页。

## 4. 业务模型与数据表

```
服务 Service (1) ── (N) 微服务 MicroService（名称 + 代码仓链接）

版本 Release (1) ── (N) 迭代 Iteration（编号、起止日期） ── (N) B版本 BVersion（版本号、转测时间）

需求/问题单 Item（type = demand | bug）
  ├── 必属一个 服务 + 版本；迭代 / B版本 可选关联（B版本须属于所选版本）
  └── (1) ── (N) 用例 TestCase（YAML 文件）
                 └── (N) 执行记录 Execution

验证数据脚本 VerificationScript：服务 × 版本 维度唯一（UNIQUE(service_id, release_id)）
```

| 表 | 关键字段 | 说明 |
|---|---|---|
| `services` | name | 服务 |
| `micro_services` | service_id, name, repo_url | 服务下的微服务 |
| `releases` | name | 版本（全局，不隶属服务） |
| `iterations` | release_id, code, start_date, end_date | 迭代 |
| `b_versions` | iteration_id, version, **zhuan_ce_time** | B版本，转测时间为必填 |
| `items` | type, code, description, service_id, release_id, iteration_id?, b_version_id?, zhuan_ce_status | 需求/问题单共用一张表 |
| `test_cases` | item_id, filename, filepath, review_status, execution_status, executed_at, result_json | 用例，文件存 `server/data/uploads/` |
| `executions` | case_id, status, result_path, log_text, result_json, started_at, finished_at | 每次执行一条记录 |
| `verification_scripts` | service_id, release_id, filename, filepath | 验证数据脚本，文件统一存为 `server/data/verification/<service_id>_<release_id>/init_data.sql` |

**状态字段取值**

- `items.zhuan_ce_status`：`not_started` 未转测 → `in_progress` 转测中 → `done` 转测完成 / `rejected` 已打回
- `test_cases.review_status`：`pending` 待评审 / `approved` 评审通过 / `rejected` 评审驳回
- `test_cases.execution_status`：`not_executed` 未执行 / `running` 执行中 / `passed` 通过 / `failed` 未通过
- `executions.status`：`queued` 排队中 / `running` 运行中 / `success` / `failed`

## 5. 页面功能

左侧菜单共 5 项。**需求、问题单、转测信息**三个页面顶部共享一条「当前服务 + 当前版本」切换条；切换后页面数据随之过滤。

| 页面 | 主要内容 |
|---|---|
| **转测信息**（默认页） | 当前服务+版本下，该版本的所有 B版本按**转测时间升序**排成纵向时间轴，并插入「今天」节点；每个 B版本节点下列出关联的需求/问题单（单号可点击跳转到对应页并按单号筛选），标注「x/y 通过」的用例执行进度 |
| **版本管理** | 版本 → 迭代 → B版本 三层树形表格；每层的新建按钮放在本层表格表头；支持编辑/删除（级联删除见 §7） |
| **服务** | 服务表格，行展开显示微服务子表；服务与微服务均可新建/编辑/删除 |
| **需求** / **问题单** | 结构完全相同，仅字段文案不同。筛选栏（单号/标题/迭代/B版本）+ 分页表格。新建按钮在表头；行展开显示用例子表 |

**需求/问题单页细节**

- 新建弹窗：版本自动取顶部「当前版本」（弹窗标题注明），表单为 单号/标题/关联迭代/关联B版本；迭代与 B版本级联（选迭代后只列该迭代下的 B版本；直接选 B版本会自动带出所属迭代）。保存后表单保留当前版本，便于连续创建。
- 行内操作：编辑 / 执行 / 删除。列表列「用例执行状态」显示 `通过数/总数`。
- 用例子表（行展开）：表头放「上传用例」按钮（支持多选），列有 文件名/评审状态/执行状态/执行时间/操作（评审、报告、删除）。
- **评审**：弹窗展示 YAML 内容，底部 通过/驳回。
- **执行**：点击后前端先预检（服务+版本已上传验证数据脚本、无用例待评审），通过后弹出环境表单（目标 IP/用户名/密码/SSH 端口）。提交后该单据下所有**评审通过**的用例依次进入执行队列；执行期间该单据不可重复执行（按钮/接口双重防护）。
- **报告**：弹窗展示该用例最近一次执行的结果 JSON。

**验证数据脚本按钮**（需求/问题单/转测信息页右上角）

- 仅接受 `.sql` 文件；上传后保存为该 服务+版本 的 `init_data.sql`，**同一服务+版本重复上传直接覆盖**；
- 支持查看内容、删除；
- 当前服务+版本未上传脚本时，无法执行用例（前端 toast 拦截 + 服务端 400 双重校验）。

## 6. 执行流程

```
点击「执行」
  → 前端预检：服务+版本有验证数据脚本？无用例待评审？
  → 弹窗填写执行环境（IP/用户名/密码/SSH端口）——仅在本次内存中传递，不落库
  → POST /api/items/:id/execute
       服务端校验顺序：
         ① 单据存在          ② 单据下有用例
         ③ 服务+版本已关联验证数据脚本（init_data.sql）
         ④ 存在评审通过的用例   ⑤ 该单据无排队/执行中的用例（409）
  → 评审通过的用例逐个建 Execution，进入并发 1 的队列
  → 队列 spawn：python <runner> <case.yaml> <result.json> <ip> <username> <password> <ssh_port>
  → 退出码 0 = success，否则 failed；结果 JSON 与 stdout/stderr 摘要写回 executions 和 test_cases
```

**执行脚本契约**（替换真实脚本时保持签名，改 `server/src/index.ts` 中的 `RUNNER_PATH`，或用环境变量 `PYTHON_PATH` 指定解释器）：

```bash
python <runner> <case.yaml绝对路径> <result.json输出路径> <ip> <username> <password> <ssh_port>
# 退出码 0 视为成功；runner 需将结果 JSON 写入 <result.json输出路径>
```

当前占位脚本 `mock_runner.py` 随机产生 3~6 个模拟检查项（约 2~8 秒），全部通过才退出 0，并输出结构化 result.json。

**验证数据脚本的使用约定**：执行用例时，该脚本作为目标环境的基础数据注入（demo 阶段仅做存储/关联/校验，未真正在目标环境执行注入）。

## 7. 级联删除规则

| 删除对象 | 一并删除 |
|---|---|
| 服务 | 其下微服务、所有验证数据脚本（文件+记录）；名下需求/问题单由外键级联 |
| 版本 | 其下所有迭代、B版本、挂在这些层级上的需求/问题单（含用例文件与执行记录）、该版本的验证数据脚本 |
| 迭代 | 其下 B版本及相关需求/问题单 |
| B版本 | 挂在该 B版本上的需求/问题单 |
| 需求/问题单 | 其下用例（文件+记录）及执行记录 |
| 用例 | 自身文件与执行记录 |

所有删除均有确认弹窗，成功提示中明确说明级联范围；文件删除失败静默忽略（不阻塞记录删除）。

## 8. API 一览（均挂 `/api` 前缀）

| 分组 | 接口 |
|---|---|
| 服务 | `GET/POST /services`，`PATCH/DELETE /services/:id` |
| 微服务 | `POST /services/:id/micro-services`，`PATCH/DELETE /micro-services/:id` |
| 验证数据 | `POST /verification-scripts`（multipart：file + service_id/release_id）、`GET /verification-scripts?service_id&release_id`（无则返回 null）、`GET /verification-scripts/content?...`（text/plain）、`DELETE /verification-scripts?...` |
| 版本/迭代/B版本 | `GET/POST /releases`，`PATCH/DELETE /releases/:id`；`GET /iterations`，`POST /releases/:id/iterations`，`PATCH/DELETE /iterations/:id`；`POST /iterations/:id/b-versions`，`PATCH/DELETE /b-versions/:id` |
| 需求/问题单 | `GET /items`（支持 type/service_id/release_id/code/description/iteration_id/b_version_id 筛选；传 page 时返回 `{total, rows}` 分页结构）、`POST /items`、`PATCH/DELETE /items/:id` |
| 用例 | `GET/POST /items/:id/test-cases`（POST 为 multipart 上传）、`GET /test-cases/:id/content`、`POST /test-cases/:id/review`（action=approve/reject）、`DELETE /test-cases/:id` |
| 执行 | `POST /items/:id/execute`（JSON：ip/username/password/ssh_port）、`GET /executions`（支持 ids 过滤）、`GET /executions/:id` |
| 转测（后端保留，界面暂未开放入口） | `POST /items/:id/zhuan-ce`、`/zhuan-ce/finish`、`/zhuan-ce/reject` |

## 9. 关键设计决策与约束

- **单据归属服务+版本**：需求/问题单必须归属一个服务和一个版本，页面通过顶部切换条隐式作用域化，避免跨服务数据混杂。
- **验证数据脚本以 服务+版本 为粒度**：执行的环境基础数据与版本绑定而非与服务绑定；`UNIQUE(service_id, release_id)` 保证一份，重复上传覆盖。
- **执行环境凭据永不落库**：执行弹窗中的 IP/账号/密码仅随本次请求在内存中传递给 runner，不写入数据库。
- **转测判定**：后端转测接口校验「已关联 B版本 且 所有用例 execution_status=passed」（注意是执行通过，而非评审通过）；目前界面未暴露转测按钮，状态机与接口保留待后续接入。
- **队列并发 1**：用例可能长时间运行，串行执行避免资源争抢；同一单据存在排队/执行中任务时拒绝再次执行（409）。
- **轻量迁移**：`db.ts` 在建表后通过 `ensureColumn`/`dropColumnIfExists`/`fixCreatedAtDefault` 做 PRAGMA 检查 + ALTER/重建，重启即完成结构演进，无独立迁移脚本。注意重建表会丢 DEFAULT，需要 `fixCreatedAtDefault` 修复。
- **文件名乱码修复**：multer/busby 按 latin1 解析 multipart 文件名，中文文件名经 `fixFilename` 还原为 UTF-8。
- **Demo 范围外**（明确不做）：用户/登录/权限、多环境部署、用例内容解析校验、消息通知、历史数据迁移。

## 10. 已知占位 / 待接入

- 执行脚本为占位实现（随机模拟结果），需按 §6 契约替换为真实脚本。
- 验证数据脚本仅在执行前做存在性校验，尚未在目标环境实际执行注入。
- 转测操作（发起/完成/打回）接口已就绪，界面入口待开放。
- 执行进度通过需求/问题单页用例子表的「执行状态」列与「报告」弹窗查看（重新展开行或刷新列表即可看到最新状态）；独立的执行记录列表页已合并，`GET /api/executions` 接口保留备用。

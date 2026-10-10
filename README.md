# 转测管理系统 Demo

需求与决策文档见 `../docs/requirements.md`。

## 结构

```
zhuanCe/
├── client/   前端 React + Vite + Ant Design 5（端口 5173）
├── server/   后端 Express + SQLite + TS（端口 3001）
└── scripts/  fake_runner.py 占位执行脚本
```

## 启动

```bash
# 后端
cd server && npm install && npm run dev

# 前端（另开终端）
cd client && npm install && npm run dev
```

打开 http://localhost:5173

## 替换真实执行脚本

接口约定：`python <runner> <case.yaml> <config.yaml> <result输出路径>`，退出码 0 视为成功。
修改 `server/src/index.ts` 中的 `RUNNER_PATH` 指向真实脚本即可。

## 核心规则

- 需求/问题单创建时必选迭代，可选关联该迭代下的 B 版本（也可后续在详情中补关联）。
- 转测前提：已关联 B 版本 **且** 该单下所有用例评审通过（有用例且全部 approved）。
- 用例执行：评审通过后可执行，上传配置文件，后台队列串行调用 Python 脚本，前端执行记录页 2 秒轮询。

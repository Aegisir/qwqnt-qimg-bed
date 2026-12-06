# qwqnt-qimg-bed

轻量的图床插件，利用当前登录 QQNT 会话票据将本地或聊天图片直传至腾讯官方 CDN 并输出直链。


## 前置插件

安装本插件前，请先确保已安装以下 QwQNT 社区前置插件：

- [`qwqnt-ipc-interceptor`](https://github.com/qwqnt-community/qwqnt-ipc-interceptor)
- [`qwqnt-hako`](https://github.com/qwqnt-community/qwqnt-hako)

## 本地构建

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

构建产物位于 `dist/`，同时会在项目根目录生成可直接安装的 `qwqnt-qimg-bed.zip`。

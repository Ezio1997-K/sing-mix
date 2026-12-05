像 singbox 一样的丝滑的 Clash 覆写脚本

本 fork 保留既有本地修补，并为 Origin 增加链式代理依赖保护。Lite 已弃用，本次不修改。

## 链式代理修复

原脚本重建 `proxy-groups` 时会删掉订阅自带的前置组。例如落地节点引用
`dialer-proxy: 前置-机场`，覆写后该组不存在，内核会拒绝加载整份配置。

现在会保留节点及 proxy-provider 的 `dialer-proxy`、provider 下载 `proxy`
所需的原始组及其传递依赖。遇到与生成的 `All`、`main` 等组重名时，保留组会
改成 `__chain_<原名>_<序号>`，并同步链路引用；不会把前置组替换成生成的 All。
普通无链式依赖的订阅输出保持不变，原有 DNS、TUN、规则和节点分类策略保留。

边界：

- 以显式内联 `proxies` 为基础；这不是 provider-only 订阅的完整支持。
- 前置组可以保留显式 `use`，但不下载 provider，无法验证远程节点内部的隐藏依赖。
- 依赖缺失、重名、静态依赖环、所需组使用 `include-all*` 时明确报错，不猜测成员或删除拨号链。
- 前置节点仍按既有策略进入分类组；需要指定落地出口时，请选择对应落地节点。
- 结构测试不等于真实连通性验证，也不涵盖客户端旧版掉线问题或 Karing。

## 离线回归与试用

需要 Node.js（验证环境为 24.16.0）和 Git；无额外依赖。仓库需包含修复前基线
`fd2e5e7db5a9d076b84c53064459abe0ca071288`，浅克隆缺失时需先取得该提交。

```bash
node --test test/chain-preservation.cjs
```

25 项虚构配置测试覆盖旧故障复现、普通订阅不变、嵌套依赖、重名改名、循环和缺失
检测、provider 显式引用及动态组拒绝。脚本在禁用动态代码生成且不提供
`require`、`process` 或网络接口的 VM 中运行，带执行超时；VM 不应作为任意恶意代码的安全边界。

试用时在客户端中新建独立覆写脚本，复制本分支 `sing-mix_origin` 的完整内容；
保留旧脚本便于切回。先核对前置组与落地节点是否出现，再选落地节点验证实际访问。
仅看到延迟数值不代表网页流量正常。此仓库提交本身不会修改运行中的客户端。

以下为原作者脚本链接，不包含本 fork 的修复；本地修复未经推送不会出现在远程链接里。

---
Origin (**国家/地区**额外分组)
```Origin
https://raw.githubusercontent.com/Sakyvo/sing-mix/refs/heads/main/sing-mix_origin
```

~~**(弃用)** Lite (无**国家/地区**分组)~~
```Lite
https://raw.githubusercontent.com/Sakyvo/sing-mix/refs/heads/main/sing-mix_lite
```

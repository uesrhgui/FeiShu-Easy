# 飞书文档抽取

作者：JunTroy · 了解我：[www.junnote.cn](https://www.junnote.cn)

GitHub：[uesrhgui/FeiShu-Easy](https://github.com/uesrhgui/FeiShu-Easy)

一个本地运行的 Chrome / Edge 扩展。粘贴你有权阅读的飞书文档链接，在侧边栏中提取正文，支持全文查找、复制和 Markdown 导出。

适合只读文档的打工人日常使用：不用向文档所有者申请复制权限，也不需要飞书企业应用凭证。

## 功能

- 支持 `feishu.cn`、`larksuite.com`、`larkoffice.com` 的 `/docx/`、`/docs/`、`/doc/`、`/wiki/` 链接
- 通过当前浏览器已有的登录态读取页面正文
- 自动滚动加载长文档中被虚拟列表暂时隐藏的块
- 解析标题、段落、列表、待办、引用、代码块、表格、图片和行内链接
- 输出阅读视图、Markdown 与纯文本
- 正文内全文检索、高亮与上一个 / 下一个匹配项
- 复制 Markdown、复制纯文本、下载 `.md` 文件
- 最近 8 条提取记录（仅保存在本机）
- 对登录页、无权限、文档不存在、加载超时给出明确提示

## 安装

需要 Chrome 116 或更高版本（Edge 等 Chromium 浏览器也可以）。

1. 在地址栏打开 `chrome://extensions`
2. 打开右上角的“开发者模式”
3. 点击“加载已解压的扩展程序”
4. 选择本项目的 `extension/` 目录
5. 建议点击浏览器工具栏的拼图图标，把“飞书文档抽取”固定出来

## 使用

1. 先确保当前 Chrome 已登录飞书，并且能正常打开目标文档
2. 点击工具栏中的“飞书文档抽取”图标，打开侧边栏
3. 任选一种方式：
   - 把飞书文档链接粘贴到输入框，点击“提取”
   - 先切到已打开的飞书文档标签页，点击“提取当前页”
4. 等待进度条完成。长文档会自动滚动加载，期间不要关闭标签页
5. 在上方搜索框输入技术名词，按 `Enter` / `Shift+Enter` 前后跳转
6. 可切换“阅读 / Markdown / 纯文本”视图，并复制或下载 Markdown

如果粘贴链接时目标文档已在当前窗口中打开，扩展会复用该标签页；否则会临时打开目标文档，提取完成后自动关闭。

## 隐私与权限

- 所有解析和提取都在本机浏览器中完成，不经过任何服务器
- 不读取、导出或上传 Cookie、密码、登录凭据
- 不调用飞书开放平台接口，也不绕过文档权限
- 只有你能在当前 Chrome 中正常阅读的页面，扩展才能读取其已渲染的正文
- `host_permissions` 只申请飞书 / Lark 域名，用于打开文档并把提取脚本注入页面
- `storage` 用于在 `chrome.storage.local` 保存最近提取记录；可随时点击“最近 → 清空”
- `clipboardWrite` 仅用于点击复制按钮时写入剪贴板

## 支持范围与限制

- 只支持飞书文字文档和知识库页面，不支持表格、多维表格、幻灯片、思维导图等资源类型
- 图片保留为 Markdown 图片链接或 `[图片]` 标记，不会下载图片文件
- 白板、思维导图、附件、内嵌网页等复杂块可能只保留占位文字或标题
- 飞书前端结构更新后，个别块可能需要调整 `extension/extractor.js` 中的选择器
- 文档很长时，滚动加载可能需要十几秒；请保持页面可访问并耐心等待
- 如果提取结果缺块，先确保文档在页面中完整渲染，切到文档标签页后点击“提取当前页”重试

## 本地演示

不安装扩展也可以直接打开 `extension/reader.html` 查看界面与交互演示：

```text
extension/reader.html?demo=1
```

演示模式使用内置示例文档，不会访问飞书。

## 开发与测试

项目没有第三方运行时依赖，只需要 Node.js 18+ 和本机 Chrome。

```bash
npm test                # 核心 URL / Markdown / 统计逻辑单元测试
npm run test:extractor  # 在真实 Chrome 中测试 DOM 抽取、虚拟滚动、延迟渲染与异常页
npm run test:ui         # 测试侧边栏阅读、搜索、视图切换、历史与错误状态
npm run icons           # 重新生成扩展图标
```

`test:extractor` 与 `test:ui` 默认使用 macOS 的 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`，并通过无头 Chrome 运行。

测试使用本地模拟的飞书文档 DOM。真实飞书私有文档依赖你的浏览器登录态，建议安装扩展后在本人有阅读权限的文档上直接验证一次。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源，Copyright (c) 2026 JunTroy。

## 目录结构

```text
extension/
  manifest.json     Chrome 扩展清单（Manifest V3）
  background.js     后台服务：标签页管理、脚本注入、提取调度
  extractor.js      页面正文识别、虚拟滚动采集与 Markdown 块解析
  core.js           URL 解析、Markdown / 纯文本生成与统计
  reader.html       侧边栏界面
  reader.css        侧边栏样式
  reader.js         侧边栏交互、搜索、复制、下载与历史
tests/              单元测试与 Chrome 冒烟测试
tools/              图标生成脚本
```

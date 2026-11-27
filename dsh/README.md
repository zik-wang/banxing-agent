# 伴行 DSH 桌面插件

`0.1.19` 由 DeepSeek Harness 桌面版承载对话。上传材料后，可在同一对话继续追问和修改。通用、财务、审核插件按任务选择，也可以在对话中起草新助理的职责，确认后启用。

- 读取 PDF 文字层和 PPTX 中的正文及表格文字，保留物理页码和幻灯片位置。
- 从同一份保存稿交付可编辑 PPTX、可搜索 PDF 或 Word。Excel 可保留数值类型并回读。
- PDF 扫描内容、幻灯片图表和公式需要对照原件。法律规则输出供复核。

## 在 Windows 的 DSH 中安装

准备支持本地 `link:` 插件的 DSH 桌面版、Node.js 22.19 或更高版本、安装了中文字体的 Windows、Python 3.10 或更高版本，以及可访问的 Qwen 兼容模型接口。

在仓库根目录执行：

```powershell
cd dsh
npm ci --ignore-scripts
python -m pip install -r requirements.txt
Copy-Item config.example.json config.local.json
```

在本机 `config.local.json` 填入模型 `baseURL`、实际模型 ID 和 Python 路径。若模型服务不要求密钥，在启动 DSH 的环境中为示例变量 `BANXING_DSH_MODEL_KEY` 设置本地占位值。有密钥的服务使用自己的密钥环境变量。配置文件只写环境变量名。

```powershell
node configure.mjs
```

在 DSH 的「插件 → 添加插件」粘贴命令输出的 `link:` 地址并启用。新建对话时选择「伴行工具」，添加材料后可直接输入「把这几份资料汇总成 PPT 和 PDF，给我两个下载文件」。

内网使用 `networkMode: "intranet"`。使用硅基流动时填写 `"cloud"` 和自己配置的共享代理地址。公网材料仍按对话授权，录音转写可配置本机 ASR。切换模型连接后重新运行配置命令并重新加载插件。

`npm test` 使用合成文件离线检验附件、导出和回读。可通过 `BANXING_DSH_TEST_PYTHON` 指定测试使用的 Python。模型服务由使用者配置。

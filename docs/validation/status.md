# 验证说明

## 核心与求解器

初始化 `vendor/dds` 子模块，并用 `python scripts/build_dds.py --native` 生成原生对照程序后，运行 `npm test`。

测试包括牌谱解析、牌号、叫牌约束、采样、Worker 通信和出牌规则；求解测试覆盖独立穷举残局、上游 100 副定约表，以及原生 DDS 与 WASM 的逐张结果比较。原生与 WASM 使用同一上游，因此另外保留独立穷举检查。

## 浏览器

安装 Chrome、运行 `npm run dev`，再在另一个终端执行：

```sh
npm run test:browser
node scripts/validate_interactions.mjs
node scripts/validate_revision.mjs
npm run test:lead
```

以上命令支持 `TRICKTRACE_URL` 指向待验证站点，默认连接 `http://127.0.0.1:5173/`。它们会操作测试浏览器中的牌例及本地存储。截图和报告保存在忽略的产物目录中。

`npm run test:browser` 运行 `scripts/validate_workbench.mjs`，默认无需私人截图，覆盖中英文九个宽度、初始资源、回退开分支、刷新恢复、无效 JSON 及旧数据保护。设置 `OCR_EXTENDED=1` 可再检查取消、换图、从识别框跳转到手牌和首攻编辑草稿。设置 `LEAD_TEST_MODE=exact` 运行 `npm run test:lead` 可检查切换排序是否重复发起求解，以及改种子是否清除过期结果。

## OCR

开源仓库不提供私人截图。`tests/fixtures/recognition.json` 保留牌张及状态标注，用于说明输入格式；`npm run test:ocr`、`validate_browser.mjs`、`validate_release.mjs` 和变体脚本需要 `images/` 中匹配的输入。缺少原图时不能复现该部分回归，也不要用不同图片套用旧标注。

可以从 DDS 上游牌例生成合成文字牌谱。当前生成脚本使用 Windows 系统字体，需要 Python 环境及相应字体；详见 [Python 环境](../python-environment.md)。

```sh
python scripts/generate_ocr_validation.py --count 80
node scripts/validate_ocr_independent.mjs
```

验证脚本需要已启动的 Vite 开发服务器和 Chrome。生成图片、标注及结果位于 `artifacts/ocr-independent/`。另外使用 `--start 80 --count 20 --output artifacts/ocr-holdout` 生成一组样本，并通过环境变量 `OCR_DIRECTORY=artifacts/ocr-holdout` 指定验证目录。

该脚本输出整图和牌张统计，但没有设定准确率通过门槛；进程正常结束不代表全部图片识别正确。曾用于调试的样本应作为开发回归集，不能继续声称是未接触的留出集。

OCR 变更应分别报告原图、合成开发样本、独立样本与压缩变体的结果，保留漏牌、误牌和状态错误。不要把合成字符分类准确率换算为真实截图准确率。机器专属报告、原图和历史发布快照不随开源仓库分发。

## 重构前后对照

在仓库根目录通过 PowerShell 准备独立的基线目录。以下示例以 `d202e07` 为基线，需要 Git 历史、Node.js 22、项目依赖和已初始化的 DDS 子模块。命令只把旧代码写进忽略的产物目录。请使用空的基线目录。

```powershell
New-Item -ItemType Directory -Force artifacts/dds-base/scripts | Out-Null
git archive --format=zip --output=artifacts/dds-base.zip d202e07 src public/dds
Expand-Archive -LiteralPath artifacts/dds-base.zip -DestinationPath artifacts/dds-base
Copy-Item scripts/benchmark_sampling.ts artifacts/dds-base/scripts/
npx.cmd --no-install vite-node artifacts/dds-base/scripts/benchmark_sampling.ts
npx.cmd --no-install vite-node scripts/benchmark_sampling.ts
npx.cmd --no-install vite-node scripts/benchmark_tables.ts
```

采样比较固定种子的完整结果摘要、尝试次数及五次计时的中位数，计时排除 DDS 和摘要计算。定约表比较逐副交替新旧顺序，双方分别使用自己的 WASM，逐格核对上游 `list100.txt`。只计 `calculateTable` 的耗时。

启动 Vite 开发服务后，在独立终端依次运行以下命令。只测七张原图可把第一行改为 `$env:OCR_DATASETS = 'supplied'`。测速保持 `OCR_CONCURRENCY=1`，单个浏览器页面连续识别不同的图片。验证合成样本前先按上文生成对应清单。

```powershell
$env:OCR_DATASETS = 'supplied,supplemental,variants,independent,holdout'
$env:OCR_MODULE = '/artifacts/dds-base/src/vision/recognize.ts'
node scripts/benchmark_ocr.mjs artifacts/old.json
$env:OCR_MODULE = '/src/vision/recognize.ts'
$env:OCR_REQUIRE_EXACT = '1'
node scripts/benchmark_ocr.mjs artifacts/new.json
node scripts/compare_ocr_benchmarks.mjs artifacts/old.json artifacts/new.json artifacts/comparison.json
```

`supplied` 对应七张原图，`supplemental` 对应另外三张手牌图，`variants` 是七张原图缩至 960 和 720 像素后按 JPEG 质量 0.85 重编码所得。四列彩色叫牌框检查完整叫牌、定约、庄家、发牌方、首攻方和局况。没有定约信息的图不计定约，缺省编辑值不能当作识别结果。程序对已标注的字段逐项核对。未知手牌须保持未知，牌张检查同时识别重复、漏牌和多牌。

## 范围限制

桌面浏览器的移动视口检查不能替代真实手机测试。战术正反例只验证已实现结构；复杂挤牌尚未全面覆盖。识牌仍可能在低清、扇形、旋转和压缩图片上失败，必须保留手工校对入口。

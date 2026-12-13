# Python 整部漫画下载

在项目目录运行，Python 3.11+；Windows 默认使用已安装的 Microsoft Edge。独立运行，无需启动 Node 服务。交付的 manjian-python-crawler.zip 包含爬虫、依赖清单、Windows 启动器、校验器与离线测试；使用现有 App 阅读时下载便携版。


默认漫画是腾讯动漫《日月同错》，ID 644371。默认下载整部作品的全部公开章节，保存完整目录和所有已成功读取章节的原图。付费与 App 限定条目保留原站链接和状态。

## Windows 一键运行

双击 crawl-python.cmd。第一次会把缺失依赖装入项目的 .python-deps 文件夹，不修改系统 Python。需要 Python 3.11+；当前电脑也支持现有 DSH 的 Python。下载目录默认 D:\manjian-resources（D 盘不存在时使用项目 downloads）。

可以在命令行传漫画 ID、输出位置和其他参数：

```bat
crawl-python.cmd --comic 644371 --output D:/manjian-resources
```

## 手动运行

```bash
python -m pip install -r requirements-crawler.txt
python scripts/tencent_crawler.py --comic 644371 --output D:/manjian-resources
```

非 Windows 平台先安装 Playwright 浏览器：

```bash
python -m playwright install chromium
```

支持详情页 URL，其他漫画只需更换 ID。指定已安装浏览器时使用 --browser "浏览器完整路径"。

## 输出内容

```text
D:/manjian-resources/644371/
  comic.json                 完整元数据与原站全部章节目录
  summary.json               每章状态、完成统计、字节数、重用图片数
  crawl.log                  逐章进度及异常信息
  index.html                 可直接用浏览器打开的本地阅读目录
  0000.jpg                   封面（实际扩展名随图片格式）
  chapters/
    0001_1_预告/
      chapter.json           图片原址、顺序、宽高、SHA-256、完成状态
      index.html             这一章的本地连续阅读页面
      0001.jpg
      0002.jpg
      ...
```

按原站目录顺序保存，目录序号和章节 ID 都写入文件夹名；图片不重编码，不调整清晰度。每张图片经过格式检查、完整解码与 SHA-256 校验。临时文件先写 .part，成功后原子替换；JSON 清单也原子写入。

## 断点续传与重试

再次执行相同命令即可续抓。完整章先校验所有已有图片，正确时跳过浏览器与图片网络下载；部分完成的章节逐张校验补缺。缺失、损坏和 hash 不符的图片会重新下载。中断后已完成图片保留，重新运行即可继续。正常取消时会先收集正在下载的图片并保存清单；网络请求和重试会重新读取当前系统代理，适合长时间任务中代理切换的情况。相同漫画目录使用独占锁，避免两个进程同时写入。


常用参数：

| 参数 | 默认值 | 用途 |
| --- | --- | --- |
| --comic | 644371 | 数字 ID 或详情页 URL |
| --output | 项目 downloads | 资源根目录；每本漫画使用 ID 子目录 |
| --workers | 2 | 同时下载图片数，1–4 |
| --chapter-workers | 2 | 并行读取章节数，1–2 |
| --retries | 2 | 每次失败后的重试次数 |
| --delay | 0.5 | 章节间隔秒数 |
| --timeout | 30 | HTTP 和页面超时秒数 |
| --reserve-mb | 512 | 最低磁盘剩余空间；达到时保存进度退出 |
| --start / --end | 1 / 0 | 目录序号区间；end=0 到末尾 |
| --limit | 0 | 仅抓前 N 个匹配公开章；0 为全部 |
| --metadata-only | 关闭 | 只保存完整目录 |
| --refresh | 关闭 | 刷新图片地址并校验重用图片 |
| --browser | 自动选择 | 自定义 Edge/Chrome/Chromium 路径 |


验证示例：

```bash
# 首次可先验证前两章
python scripts/tencent_crawler.py --comic 644371 --output D:/manjian-resources --limit 2
# 继续全本，前两章会复用
python scripts/tencent_crawler.py --comic 644371 --output D:/manjian-resources
# 单独补抓原站目录第 20–30 项
python scripts/tencent_crawler.py --comic 644371 --output D:/manjian-resources --start 20 --end 30
# 运行解析与完整性测试
python -m unittest discover -s tests -p "test_*.py" -v
# 离线核对整部所有原图与 SHA-256
python scripts/verify-crawler.py --directory D:/manjian-resources/644371
```

退出码：0=本次选中的公开章节均完成；2=部分章节待重试；1=环境、目录或存储等错误；130=用户中断。summary.json 的 status=complete 表示整部公开章节全部完成，partial 表示指定范围成功，incomplete 表示有待重试章节；查看各章状态即可定位。

## App 本地阅读

项目 data/library-config.json 的 roots 指定下载根目录。App 会优先从已完整下载章节读取元数据与图片。下载过程中已完成的新章会陆续出现；打开漫画详情页可查看本地可读状态。配置其他电脑时，把 roots 改为实际资源目录，或把漫画 ID 文件夹放入项目 downloads。

保持本地服务运行时，无需外网即可阅读已下载的完整章节。通过原站获取新作品和新章节时需联网。浏览器直接打开下载目录的 index.html 也能阅读，与 App 服务独立。

## 本次完整抓取结果

《日月同错》ID 644371：完整目录 306 条，全部 291 个公开章节完成，6,925 张原图共 5,214,072,249 字节（约 5.21 GB），失败章节 0。其余 15 个 App 限定条目保留原站链接。所有原图均经独立完整解码、SHA-256、字节数与尺寸校验，306 条目录链接均核对通过；结果记录在资源目录 verification.json 及项目 artifacts/crawler-verification.json，fullPublicArchive=true。

本机原图保存在 D:/manjian-resources/644371，直接打开其中 index.html 或 App 的“本地漫画”阅读。源码包和便携包包含程序与报告，原图资源保留在上述独立目录；搬到其他电脑时一同复制该漫画文件夹并配置书库根目录。

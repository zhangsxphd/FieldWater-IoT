# FieldWater IoT 开发约束

田水智联 FieldWater IoT 面向农田水量监测与灌溉试验。架构为独立 Node.js/Fastify 后端、SQLite、React 前端和可扩展的真实数据接入层；网关与传感器分开建模。正式业务库仅使用实际仪器数据，遵守 `docs/REAL_DATA_POLICY.md`。

目录按功能逐步建立：`backend/`、`frontend/`、`docs/`。后端使用 `npm ci --prefix backend` 安装、`npm start --prefix backend` 启动、`npm test --prefix backend` 测试。前端使用 `npm ci --prefix frontend` 安装、`npm run dev --prefix frontend` 启动、`npm run build --prefix frontend` 构建。浏览器回归使用 `npm run test:e2e --prefix frontend`，必须由脚本创建隔离临时数据库；不得复用正在运行的业务服务。

每个独立功能或文档批次检查敏感信息、运行相关测试、执行 `git diff --check`、检查暂存区，使用英文 Conventional Commits 提交并立即推送；核对远端 SHA。不得强推、擅自重写历史或清理未知文件。保护规则存在时不得绕过。任务结束检查状态。

保留原始报文、来源与解析错误，禁止编造仪器协议或监测数据。测试数据只可进入隔离测试数据库。用户授权的本地演示只在 `backend/demo/` 的内存数据库运行，入口为 `npm run demo --prefix frontend`（127.0.0.1:5182）。正式服务不挂载演练接口。示例原文、测量、导出及页面必须标出演示来源。测试覆盖实际行为，未执行的测试不能报告通过。不得提交 `.env`、凭据、密钥和数据库文件。开发服务仅供本机使用，生产接入需独立安全设计。

禁止修改 LanSense 源码、数据库、配置或服务；不复制其 `.git`、真实环境变量和凭据。用户已授权 FieldWater 部署到 /srv/field 和 field.lansensecloud.cn。仅更新本站服务和独立虚拟主机，部署前验证版本和备份，禁止复用其他站点凭据或操作真实 DTU。

网关与仪器分别管理，禁止传感器表单修改共享网关配置；通信状态和数据时效独立判断。正常查询只包含通过质量筛选的记录，原始失败/重复/冲突必须可审计。设备时间缺失与服务器接收时间分开标记。先按仪器、指标、单位筛选再分页。

用户已明确要求只保留 `main`：直接在 main 上分批开发、测试、提交和推送，不创建其他本地或远程分支。既有开发分支已在保留全部提交历史的前提下快进合入 main 并删除。若 main 保护规则阻止推送，保留本地提交并报告，不绕过保护或自行新建分支。

多指标报文必须先保存原文，再以事务写入整批测量；结构错误不允许部分入库，各指标质量分别保存。协议档案不可覆盖，语义与解析快照随原文保留。完整范围统计必须在服务端计算，不能把图表上限当成统计样本范围。采集时间查询不能回退接收时间，试验归属只按实际采集时间和非重叠安装区间判断。告警确认与恢复分开，对应指标的新观测才可恢复其异常。

备份恢复命令见 `docs/BACKUP.md`，恢复只能写新路径。main 推送后检查 `.github/workflows/ci.yml` 的实际结果。`node scripts/check-repository.mjs` 检查跟踪文件；它是辅助检查，不代替人工审查凭据和数据来源。

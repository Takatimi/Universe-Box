# 前端开发记录
2026-12-18 预检 Node 24.18.1、npm 11.16.0，分支仅有 docs。已核对 UI 规范覆盖两种分配方式与 Mock 隔离。
be30ef8 规范与边界。已核对 master 49142e3，默认五目标。
Mock Node 断言通过，5 目标、主星/文件/null 切换、同名隔离、无效目标与启动拒绝。
c5d7209 Mock。
临时 pnpm 下载重试成功。Edge 四轨道速度 1→约95ms时0.57→0，移出恢复1，visible=false 后60ms读数0。
a9ef70f 轨道交互。
临时 tsc、Vite 6.4.6 build、Edge 1050×680 实测模拟启动、主星和办公拖放 9→8→7、菜单清除、同名搜索2项、375×680 无横向溢出通过。
1b9c00c 列表与交互。
离线 tsc 与 session 测试通过，先订阅再读、写入后事件刷新、失败后恢复、两轮共4次解订阅。下载已结束，未发现关联下载进程。
83b7a74 会话队列。
离线 tsc、Vite、Edge 回归通过。按约定路径探测 src/native/index.ts，模拟宿主缺模块时提示 Missing desktop adapter，示例行数0。真实适配层未提交，待联调。临时 lucide 1.94 与根 ^0.468.0 不同，未验证根依赖。
208cc08 宿主隔离与构建时接入点。
Python 宿主切换，离线 node --test src/host.test.mjs 4/4，通过默认等待、显式 mock、宿主屏蔽和清理。
71d7d19 宿主检测。
bacc96d 补充已注入完整 API 的晚加载路径与初始隐藏。离线 Node 5/5、tsc、Vite、Edge 默认0条、?mock=1 交互、pywebview空对象阻止示例及缺适配层提示均通过。
b3e5c82 Python 宿主入口。
离线清理核实 ub05bb，8份源码副本哈希与工作树相同，解除94个内部 junction，剩余清理受阻详见失败记录。未变更共享缓存。
2026-12-18 [Takatimi/planet-orbits] 实现星球多轨道分层运行（8e2d6e6）：新增 src/orbitLayout.ts 与 src/orbitMotion.ts，基于稳定 target.id（FNV-1a+fmix32 + Mulberry32，盐值 universe-box:orbit:s520:）确定性派生每颗卫星的独立轨道半径（24–46.5cqw）、开普勒缩放公转周期（44–118s）、初始相位、微尺度比例及视觉原型；列表增删或重排不引起已有星球跳轨。每颗卫星渲染独立 .orbit-track 轨道线并在悬停/聚焦/选中/拖入时点亮；单卫星悬停/键盘聚焦仅平滑制动该卫星（220ms 缓动至 0 并 pause），拖动及窗口隐藏/最小化/减少动态偏好立即暂停全部 orbit 动画（CPU 趋近 0%），不误触非 orbit 动画。
2026-12-18 [Takatimi/planet-orbits] 实现真实深空星球视觉质感升级（5fd19ed）：新增 src/planetTexture.ts，纯 GPU CSS transform + 分层渐变 + 本地程序化 SVG 表面纹理（云带/大陆/风暴/陨石坑/微噪点），无外部素材、无 Three.js/WebGL。为卫星叠加 Terminator 明暗交界球体阴影、Fresnel 大气边缘微光、克制高空散射高光与前后双层 clip-path 遮罩星环（含 Cassini 分缝）；为主星升级真实临边昏暗光球层、等离子丝状纹理与多层日冕。
离线自测：`node --test src/orbitLayout.test.mjs src/orbitMotion.test.mjs src/planetTexture.test.mjs src/host.test.mjs` 16/16 全部通过（覆盖确定性派生、增删重排防跳轨、默认4卫星轨道间距>=5cqw与开普勒速度序、单星平滑制动、隐藏/拖动零 rAF 立即暂停、程序化 SVG 纹理确定性及宿主检测回归）。DTO 核对：现有 Target.id（持久化且改名不变）与 DesktopItem.id 已完全满足 M1 多轨道派生与外观渲染，无需后端改动；后续若支持用户自定义轨道/外观，建议在 Target 上增加可选字段 orbitRadius/orbitIndex、orbitSpeed、planetTheme/appearance、role。
2026-12-18 [Takatimi/planet-preview-integration] Item 10 多轨道视觉与预览集成：基于 Takatimi/planet-orbits（7e0791c）新建独立集成分支并与 master（9853a4f）无冲突合入（708d1e8）。检查离线构建条件：工作区无 node_modules，系统无全局 tsc/vite/esbuild/pnpm，不具备离线重新打包条件；严格遵守离线规范保留 master 合入的旧版 preview/preview.html（001a124，424,938 字节，旧单轨构建），未手改压缩包或伪造产物。修复 src/Orbit.tsx 的 onDragLeave 条件清理（仅 prev === id 时清除 over，避免跨相邻星球拖放时高亮闪烁）并新增 src/orbitIntegration.test.mjs（b289a52）。离线全量自测 `node --test src/orbitLayout.test.mjs src/orbitMotion.test.mjs src/planetTexture.test.mjs src/host.test.mjs src/orbitIntegration.test.mjs` 19/19 通过：覆盖不跳轨（增删/重排/改名稳定 ID 轨道不变）、拖放（拖动即停零 rAF、主星/卫星归类计数 9→8→7、非法目标拒绝且快照不损坏、退回待整理、拖放结束平滑恢复）与停动（单星悬停平滑减速暂停、悬停途中窗口隐藏取消 rAF 立即全停、恢复可见后保持悬停星暂停而其余恢复）。

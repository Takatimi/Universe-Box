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

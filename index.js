/**
 * 余量（local-quota）：一个包，两种界面。
 *
 * - 手机 App（dsh-go）：lib/native.js 提供状态条 + 原生面板。
 * - 网页版（官方 Harness）：lib/host.js 提供 /quota/* 路由，client.js 画侧栏面板。
 *
 * 两半都读写 $DSH_HOME/quota-accounts.json，所以配置只配一次。
 * 哪一半生效由运行环境决定：没有 dshGo 时原生那半自动不注册。
 */
import { apply as nativeApply } from './lib/native.js'
import { apply as hostApply } from './lib/host.js'
import { applyModels, trace } from './lib/models.js'
import { panel } from './lib/panel.js'
import { closeAllShares } from './lib/lan.js'

export const name = 'local-quota'

/**
 * cordis 的上下文代理按 `inject` 放行：没声明的服务一读就抛
 * `cannot get property "llm" without inject`（@deepseek-ai/cordis/lib/index.js:1257）。
 * 注册适配器要用 llm 服务，所以必须在这里声明；声明后插件会等 llm 就绪再启动。
 */
export const inject = ['llm']

export function apply(ctx) {
  trace('apply start')
  // 手机原生界面：桥接层在场时才会真正注册胶囊 / 面板。
  nativeApply(ctx)
  // 模型分组：注册自己的 LlmAdapter，一个「归类」占选择器里一个分组。
  // 注册失败只降级（面板照样能打开），不把整个插件拖成「异常」。
  try {
    applyModels(ctx)
  } catch (error) {
    const message = String(error?.message ?? error)
    ctx.logger?.warn?.(`local-quota: 注册模型适配器失败 ${message}`)
    trace(`applyModels failed: ${message}`)
  }
  // 面板独立注册：上面失败时仍然能看到分组和报错，方便自己修配置。
  try {
    panel(ctx)
  } catch (error) {
    ctx.logger?.warn?.(`local-quota: 面板注册失败 ${String(error?.message ?? error)}`)
  }
  // 局域网分享/发现：**不**在启动时常驻监听。只有真的发起分享时才占 UDP 端口，
  // 别人点「搜索附近」时才发探测；插件卸载或重载时把残留的分享端口关掉。
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      closeAllShares()
    }, 'local-quota: lan cleanup')
  }
  // 网页版：路由挂在 webServer 上，等依赖就绪再挂。
  ctx.inject(['webServer', 'connection'], (scope) => {
    hostApply(scope)
  })
}

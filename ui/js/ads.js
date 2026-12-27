// 广告位（Adslot 模块）。出厂关着，不联网、不占位置。单独预览界面时没有这个模块，什么都不做。
import {app} from './ui.js'
const ads=window.CDAds
let account=null
ads?.init({app:'com.creaduck.just-edit-it',version:app.version,isSubscriber:()=>account?.subscriber!==false})
/** 登录或订阅状态变了就告诉广告模块，订阅用户立刻不显示。 */
export function adAccount(a){account=a;ads?.refresh()}
/** 放一个广告位，返回离开页面时要调用的函数。 */
export function adSlot(el,slot){const handle=ads?.mount(el,slot);return()=>handle?.unmount()}

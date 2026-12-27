/** 界面约定的错误：{code, message}。 */
export class AppError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

const networkCodes = ["ENOTFOUND", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"];

export function toAppError(error) {
    if (error instanceof AppError) {
        return error;
    }
    if (error?.name === "AbortError") {
        return new AppError("cancelled", "已取消");
    }
    if (error?.name === "TimeoutError" || networkCodes.includes(error?.code) || networkCodes.includes(error?.cause?.code)) {
        return new AppError("offline", "连不上 CreaDuck，请检查网络后重试");
    }
    return new AppError("failed", error?.message || "操作失败");
}

/** CDK 抛出的错误转成界面能处理的错误。模型没开通先看上游的错误代码，再看文字（线上的代码写法还没核对过）。 */
export function kitError(error) {
    if (error instanceof AppError) {
        return error;
    }
    const message = error?.message || "";
    if (error?.reason === "insufficientBalance" || /余额不足|insufficient/i.test(message)) {
        return new AppError("insufficient_balance", "积分不足，请先充值");
    }
    if (error?.reason === "unauthorized" || error?.code === "notConnected") {
        return new AppError("unauthorized", "登录已失效，请重新登录 CreaDuck");
    }
    if (error?.code === "cancelled") {
        return new AppError("cancelled", "已取消");
    }
    if (error?.code === "timeout") {
        return new AppError("offline", "CreaDuck 太久没有回应，请稍后再试");
    }
    if (error?.code === "network") {
        return new AppError("offline", "连不上 CreaDuck，请检查网络后重试");
    }
    if (/has not activated the model|ModelNotOpen|model_not_found|模型不存在|模型已下架/i.test(`${error?.upstreamCode} ${message}`)) {
        return new AppError("model_unavailable", "这个模型暂时不能用");
    }
    return toAppError(error);
}

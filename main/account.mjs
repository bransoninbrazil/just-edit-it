import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { AppError, kitError } from "./errors.mjs";

const require = createRequire(import.meta.url);
const { CreaDuckKit } = require("../lib/cdk/creaduck-kit.js");
const hub = require("../lib/cdk/creaduck-hub.js");

const IDENTITY = { client: "Just Edit It", scene: "AI 改图" };
const LOGIN_TIMEOUT = 600000;

/**
 * CreaDuck 登录和积分，全部走 CDK（lib/cdk，原样复制，不要改）。
 * 这里只管 CDK 不管的事：密钥存在哪、打开 CREADUCK-API 等用户登录、断网时界面显示什么。
 */
export class Account {
    constructor({ file, openUrl, onChange = () => {}, server = "https://api.creaduck.com", hubDir, hubInstalled = hub.hubInstalled, pollMs = 2000 }) {
        Object.assign(this, { file, openUrl, onChange, hubInstalled, pollMs });
        // hubDir 只有测试会传；不传就用 CDK 的默认目录。
        this.follow = { installed: hubInstalled, interval: pollMs, ...(hubDir && { dir: hubDir }) };
        this.hubDir = hubDir;
        try {
            this.state = JSON.parse(readFileSync(file, "utf8"));
        } catch {
            this.state = {};
        }
        this.kit = new CreaDuckKit({
            ...IDENTITY,
            base: `${server}/v1`,
            store: { load: () => this.state.apiKey || null, save: (key) => this.write({ apiKey: key || undefined }) },
            onAccountChange: () => this.changed(),
        });
    }

    write(patch) {
        this.state = { ...this.state, ...patch };
        mkdirSync(dirname(this.file), { recursive: true });
        writeFileSync(this.file, JSON.stringify(this.state), { mode: 0o600 });
    }

    /** 登录过程中由 login 返回结果，不另外通知界面。 */
    changed() {
        if (!this.pending) {
            this.onChange(this.view());
        }
    }

    followHub() {
        return hub.followAccount(this.kit, { ...this.follow, onState: (state) => state.changed && this.changed() });
    }

    /** 启动时调用，不会打开浏览器。之后 CREADUCK-API 换账号由 CDK 自己盯着。 */
    async start() {
        // 0.2.4 及以前自己记的“用户退出过”，等用户再点登录。之后退出由 CDK 记住。
        if (this.state.signedOut) {
            return;
        }
        // 0.2.4 及以前由 CREADUCK-API 发的密钥，CDK 不认得是它发的。连得上时重新领一把，旧的由中转站停用。
        const old = this.state.managed && this.hubInstalled() && (await this.kit.refreshAccount()) ? this.state.apiKey : null;
        if (old) {
            this.kit.setKey(null);
        }
        const state = await this.followHub();
        if (old && state.error) {
            this.kit.setKey(old);
        } else if (old) {
            this.write({ managed: undefined });
        }
    }

    view() {
        const info = this.kit.account;
        const loggedIn = this.kit.isConnected;
        return {
            loggedIn,
            email: (loggedIn && (info?.email || this.state.email)) || "",
            credits: loggedIn ? (info?.available ?? null) : 0,
            creditsPerCny: 10,
            lowBalance: Boolean(loggedIn && info?.lowBalance),
            managedByHub: loggedIn && this.kit.hub?.state === "managed",
            hubInstalled: this.hubInstalled(),
            subscriber: this.kit.isSubscriber,
        };
    }

    /** 连不上时保持登录，手动工具照常能用，积分显示为未知；密钥失效才算退出。 */
    async refresh() {
        if (!this.kit.isConnected) {
            return this.view();
        }
        try {
            const { email } = await this.kit.refreshAccount({ strict: true });
            if (email !== this.state.email) {
                this.write({ email });
            }
            return this.view();
        } catch (error) {
            if (error.reason === "unauthorized") {
                this.kit.setKey(null);
                this.kit.account = null;
                return this.view();
            }
            return { ...this.view(), credits: null, lowBalance: false };
        }
    }

    async login(onPending) {
        this.cancelLogin();
        const controller = new AbortController();
        this.pending = controller;
        const { signal } = controller;
        const open = async (verifyUrl, userCode = "") => {
            this.verifyUrl = verifyUrl;
            onPending({ userCode, verifyUrl });
            await this.openUrl(verifyUrl);
        };
        let code;
        const connect = () => this.kit.connect({ signal, onPending: ({ userCode }) => (code = userCode), open: (url) => open(url, code) });
        try {
            if (this.state.signedOut) {
                this.write({ signedOut: undefined });
                await this.followHub();
            }
            try {
                await connect();
            } catch (error) {
                if (error.code !== "hubLogin") {
                    throw error;
                }
                await open(hub.LOGIN_URL);
                if ((await this.waitForHub(signal)) !== "managed") {
                    await connect();
                }
            }
            return await this.refresh();
        } catch (error) {
            throw signal.aborted ? new AppError("cancelled", "已取消登录") : kitError(error);
        } finally {
            if (this.pending === controller) {
                this.pending = null;
            }
        }
    }

    async waitForHub(signal) {
        let last = hub.readHubKey(this.hubDir);
        for (const deadline = Date.now() + LOGIN_TIMEOUT; Date.now() < deadline; ) {
            await sleep(this.pollMs, undefined, { signal });
            const key = hub.readHubKey(this.hubDir);
            if (key && key !== last) {
                last = key;
                const { state } = await this.followHub();
                if (state !== "needLogin") {
                    return state;
                }
            }
        }
        throw new AppError("failed", "等待登录超时，请重试");
    }

    async reopen() {
        if (this.pending && this.verifyUrl) {
            await this.openUrl(this.verifyUrl);
        }
    }

    cancelLogin() {
        this.pending?.abort();
        this.pending = null;
    }

    async logout() {
        this.cancelLogin();
        await this.kit.disconnect();
        this.write({ email: undefined });
        return this.view();
    }

    async topup() {
        await this.openUrl(this.kit.topupURL);
    }

    stop() {
        hub.stopFollowing(this.kit);
    }
}

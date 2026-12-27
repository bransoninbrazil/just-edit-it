import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Account } from "../main/account.mjs";
import { startFake } from "./fake-server.mjs";

async function setup(t, withHub, saved) {
    const fake = await startFake();
    const home = await mkdtemp(join(tmpdir(), "jei-account-"));
    const file = join(home, "account.json");
    if (withHub) await mkdir(join(home, "hub.app"));
    if (saved) await writeFile(file, JSON.stringify(saved));
    const opened = [];
    const changes = [];
    const accounts = [];
    const open = (server = fake.url) => {
        accounts.at(-1)?.stop();
        accounts.push(
            new Account({
                file, server, hubDir: home, hubInstalled: () => existsSync(join(home, "hub.app")), pollMs: 20,
                openUrl: (url) => opened.push(url), onChange: (view) => changes.push(view),
            }),
        );
        return accounts.at(-1);
    };
    t.after(async () => {
        accounts.at(-1).stop();
        fake.close();
        await rm(home, { recursive: true });
    });
    const until = async (check) => {
        for (let i = 0; i < 100 && !check(); i++) await sleep(20);
        assert.ok(check());
    };
    return { fake, file, account: open(), restart: open, opened, changes, until, hubFile: join(home, "hub.key"), setHub: (key) => writeFile(join(home, "hub.key"), key) };
}

test("没装 CREADUCK-API：浏览器授权，密钥文件只有本人可读", async (t) => {
    const { account, opened, file } = await setup(t, false);
    await account.start();
    let pending;
    const view = await account.login((value) => (pending = value));
    assert.equal(pending.userCode, "ABCD-2345");
    assert.deepEqual([view.email, view.credits, view.managedByHub], ["c@x", 50, false]);
    assert.equal(opened.length, 1);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
});

test("取消登录", async (t) => {
    const { account } = await setup(t, false);
    await assert.rejects(account.login(() => setTimeout(() => account.cancelLogin())), { code: "cancelled" });
});

test("跟随 CREADUCK-API：自动登录、换账号作废旧密钥、退出后断开", async (t) => {
    const { account, setHub, hubFile, fake, opened, changes, until } = await setup(t, true);
    await setHub("hubA");
    await account.start();
    assert.deepEqual([account.view().email, account.view().managedByHub], ["a@x", true]);
    await account.start();
    assert.equal(fake.state.issued, 1, "账号没变不重新签发");
    await setHub("hubB-long");
    fake.state.keys["hubB-long"] = "b@x";
    await until(() => account.view().email === "b@x");
    assert.deepEqual(fake.state.revoked, ["app1"]);
    await rm(hubFile);
    await until(() => !account.view().loggedIn);
    await until(() => changes.at(-1)?.loggedIn === false);
    assert.deepEqual(fake.state.revoked, ["app1", "app2"]);
    assert.equal(opened.length, 0);
});

test("CREADUCK-API 没登录：打开它，登录后自动继续", async (t) => {
    const { account, setHub, opened } = await setup(t, true);
    await account.start();
    const login = account.login(() => setTimeout(() => setHub("hubA"), 30));
    assert.equal((await login).email, "a@x");
    assert.match(opened[0], /^creaduckapi:/);
});

test("等 CREADUCK-API 登录时可以取消", async (t) => {
    const { account } = await setup(t, true);
    await assert.rejects(account.login(() => setTimeout(() => account.cancelLogin(), 30)), { code: "cancelled" });
});

test("自己退出后，重启不会又自动登录", async (t) => {
    const { account, restart, setHub, fake, opened } = await setup(t, true);
    await setHub("hubA");
    await account.start();
    assert.equal((await account.logout()).loggedIn, false);
    const again = restart();
    await again.start();
    await sleep(100);
    assert.equal(again.view().loggedIn, false);
    await setHub("hubB-long");
    fake.state.keys["hubB-long"] = "b@x";
    await sleep(100);
    assert.equal(again.view().loggedIn, false, "CREADUCK-API 换账号也不自动登录");
    const view = await again.login(() => {});
    assert.deepEqual([view.email, view.managedByHub, opened.length], ["b@x", true, 0]);
    const last = restart();
    await last.start();
    assert.equal(last.view().loggedIn, true);
});

test("0.2.4 退出过的，升级后仍不自动登录，点登录才恢复", async (t) => {
    const { account, setHub } = await setup(t, true, { signedOut: true });
    await setHub("hubA");
    await account.start();
    assert.equal(account.view().loggedIn, false);
    assert.equal((await account.login(() => {})).email, "a@x");
});

test("0.2.4 的登录直接沿用；由 CREADUCK-API 发的换成 CDK 认得的", async (t) => {
    const own = await setup(t, false, { apiKey: "old", email: "c@x", managed: false });
    own.fake.state.keys.old = "c@x";
    await own.account.start();
    assert.equal((await own.account.refresh()).credits, 50);
    assert.equal(own.fake.state.issued, 0);

    const managed = await setup(t, true, { apiKey: "old", email: "a@x", managed: true });
    managed.fake.state.keys.old = "a@x";
    await managed.setHub("hubA");
    await managed.account.start();
    assert.equal(managed.account.kit.key, "app1");
    await rm(managed.hubFile);
    await managed.until(() => !managed.account.view().loggedIn);
});

test("断网保持登录、积分未知；密钥失效才退出", async (t) => {
    const { account, restart, fake } = await setup(t, false);
    await account.login(() => {});
    const offline = restart("http://127.0.0.1:1");
    await offline.start();
    const view = await offline.refresh();
    assert.deepEqual([view.loggedIn, view.email, view.credits], [true, "c@x", null]);
    const online = restart();
    assert.equal((await online.refresh()).credits, 50);
    delete fake.state.keys.app1;
    assert.equal((await online.refresh()).loggedIn, false);
});

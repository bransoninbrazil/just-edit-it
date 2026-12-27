const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("jei", {
    invoke: (name, input) => ipcRenderer.invoke("jei", name, input),
    on: (channel, listener) => {
        if (!["login-pending", "account-changed"].includes(channel)) {
            return () => {};
        }
        const handler = (_event, payload) => listener(payload);
        ipcRenderer.on(channel, handler);
        return () => ipcRenderer.off(channel, handler);
    },
});

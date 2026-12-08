const fs = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");
const chrome = require("./chrome.cjs");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

module.exports = async function browser(directory) {
  const child = spawn(chrome, ["--headless", "--no-sandbox", "--disable-gpu",
    "--disable-dev-shm-usage", "--remote-debugging-port=0", "--user-data-dir=" + directory, "about:blank"],
  { stdio: "ignore" });
  let port;
  for (let attempt = 0; attempt < 200; attempt++) {
    try { port = (await fs.readFile(path.join(directory, "DevToolsActivePort"), "utf8")).split("\n")[0]; break; }
    catch (error) { if (error.code !== "ENOENT") throw error; await delay(50); }
  }
  if (!port) { child.kill(); throw new Error("Chrome did not start"); }
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let serial = 0;
  const pending = new Map(), errors = [];
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data), item = pending.get(message.id);
    if (item) {
      pending.delete(message.id); clearTimeout(item.timer);
      if (message.error) item.reject(new Error(message.error.message));
      else item.resolve(message.result);
    } else if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error("CDP timeout: " + method)); }, 15000);
    pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }));
  });
  await send("Runtime.enable"); await send("Page.enable");
  return {
    send, errors,
    async evaluate(expression) {
      const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
      return result.result.value;
    },
    async stop() {
      try {
        if (child.exitCode === null) {
          const closed = new Promise(resolve => child.once("exit", resolve));
          try {
            await send("Browser.close");
          } finally {
            if (child.exitCode === null) child.kill();
            await closed;
          }
        }
      } finally {
        socket.close();
      }
    },
  };
};

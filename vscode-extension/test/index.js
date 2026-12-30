// Runs inside a real VS Code: see STATUS.md for the command. No network, no real key.
const assert = require("node:assert");
const vscode = require("vscode");

exports.run = async () => {
  let provider;
  const real = vscode.lm.registerMcpServerDefinitionProvider;
  assert.equal(typeof real, "function");
  const ext = vscode.extensions.getExtension("telegraphprotocol.telegraph");
  assert.ok(ext, "extension is loaded");
  await ext.activate();
  const commands = await vscode.commands.getCommands(true);
  assert.ok(commands.includes("telegraph.setApiKey") && commands.includes("telegraph.removeApiKey"));

  // Second activation with a stand-in context, to look at what the provider returns.
  const secrets = new Map();
  const change = new vscode.EventEmitter();
  const context = {
    subscriptions: [],
    extension: ext,
    globalState: { get: () => true, update: async () => {} },
    secrets: {
      onDidChange: change.event,
      get: async (k) => secrets.get(k),
      store: async (k, v) => (secrets.set(k, v), change.fire({ key: k })),
      delete: async (k) => (secrets.delete(k), change.fire({ key: k })),
    },
  };
  const own = {};
  const fake = {
    ...vscode,
    commands: { ...vscode.commands, registerCommand: (id, fn) => ((own[id] = fn), { dispose() {} }) },
    lm: { registerMcpServerDefinitionProvider: (id, p) => ((provider = p), { dispose() {} }) },
    window: { showInputBox: async (o) => {
      assert.equal(o.password, true);
      assert.ok(o.validateInput("sk-nope"));
      assert.equal(o.validateInput(" anjoman_fakefakefakefakefake "), undefined);
      return " anjoman_fakefakefakefakefake ";
    } },
  };
  const Module = require("node:module");
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../extension.js"), "utf8");
  const m = { exports: {} };
  new Function("require", "module", src)((n) => (n === "vscode" ? fake : Module.createRequire(__filename)(n)), m);
  await m.exports.activate(context);

  assert.deepEqual(await provider.provideMcpServerDefinitions(), [], "no key, no server");
  let fired = 0;
  provider.onDidChangeMcpServerDefinitions(() => fired++);
  await own["telegraph.setApiKey"]();
  const [def] = await provider.provideMcpServerDefinitions();
  assert.ok(def instanceof vscode.McpHttpServerDefinition);
  assert.equal(def.uri.toString(), "https://mcp.telegraphprotocol.com/mcp");
  assert.equal(def.headers.Authorization, "Bearer anjoman_fakefakefakefakefake");
  await own["telegraph.removeApiKey"]();
  assert.deepEqual(await provider.provideMcpServerDefinitions(), []);
  assert.equal(fired, 2, "VS Code is told when the key is set and removed");
  require("node:fs").writeFileSync(process.env.TELEGRAPH_TEST_OUT, "PASS " + vscode.version);
};

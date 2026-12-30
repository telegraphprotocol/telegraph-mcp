const vscode = require("vscode");

const SERVER = "https://mcp.telegraphprotocol.com/mcp";
const KEYS_PAGE = "https://anjoman.ai/dashboard/api-keys";
const SECRET = "telegraph.apiKey";
// Same rule as the server (telegraph-mcp src/config.ts).
const KEY = /^(anjoman|tgk)_[A-Za-z0-9_-]{20,}$/;

async function setApiKey(context) {
  const key = await vscode.window.showInputBox({
    title: "Telegraph: Set API Key",
    prompt: `Anjoman API key. Create one at ${KEYS_PAGE}`,
    placeHolder: "anjoman_...",
    password: true,
    ignoreFocusOut: true,
    validateInput: (v) => (KEY.test(v.trim()) ? undefined : "An Anjoman API key starts with anjoman_"),
  });
  if (key) await context.secrets.store(SECRET, key.trim());
}

function activate(context) {
  const changed = new vscode.EventEmitter();
  context.subscriptions.push(
    changed,
    context.secrets.onDidChange((e) => e.key === SECRET && changed.fire()),
    vscode.commands.registerCommand("telegraph.setApiKey", () => setApiKey(context)),
    vscode.commands.registerCommand("telegraph.removeApiKey", () => context.secrets.delete(SECRET)),
    vscode.lm.registerMcpServerDefinitionProvider("telegraph", {
      onDidChangeMcpServerDefinitions: changed.event,
      // The server refuses every request without a key, so there is nothing to offer until one is set.
      provideMcpServerDefinitions: async () => {
        const key = await context.secrets.get(SECRET);
        if (!key) return [];
        return [
          new vscode.McpHttpServerDefinition(
            "Telegraph",
            vscode.Uri.parse(SERVER),
            { Authorization: `Bearer ${key}` },
            context.extension.packageJSON.version,
          ),
        ];
      },
    }),
  );

  firstRun(context); // not awaited: the message stays open until answered, and activation must not wait for it
}

async function firstRun(context) {
  if (context.globalState.get("asked") || (await context.secrets.get(SECRET))) return;
  await context.globalState.update("asked", true);
  const pick = await vscode.window.showInformationMessage(
    "Telegraph needs an Anjoman API key. Answers are paid from that account.",
    "Set API Key",
    "Create a Key",
  );
  if (pick === "Set API Key") await setApiKey(context);
  if (pick === "Create a Key") await vscode.env.openExternal(vscode.Uri.parse(KEYS_PAGE));
}

module.exports = { activate };

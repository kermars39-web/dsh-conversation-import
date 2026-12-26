# Conversation Import (DeepSeek Harness plugin)

Import a local Codex conversation thread into a native DeepSeek Harness Session, filed under the
thread's own working directory, so you can continue it inside Harness — with tool calls, titles and
timestamps reconstructed — and keep it updated with an optional auto-sync.

入口：左侧栏 **更多 → 导入**（不占用外层导航行）。

## What it does

- Resolves a conversation deep link (`codex://threads/<id>` or a bare thread id) against the local
  Codex rollout store and rebuilds it as a Harness Session.
- Rebuilds turns, steps, user attachments, tool calls and results as native Harness session events: `bash`, `write`,
  `edit`, `web_search`, `web_fetch`, with real timestamps and the original title.
- Files the Session under the original `cwd` (existing Harness workspace, or creates one), so it
  shows up in the sidebar where that project lives.
- Shows the most recent conversations grouped by their original working directory, with a flat
  list view as an alternative.
- Optionally keeps the imported Session in sync: every 60 seconds new **completed** turns from the
  source thread are appended, with a divergence guard that stops syncing once you continue the
  conversation locally.

## Requirements

- DeepSeek Harness desktop `0.2.1-rc.5` or later (`<0.4.0`; verified loading on `0.3.0-rc.4`).
- Local Codex data under `~/.codex` (the thread you want to import must exist on this machine).
- macOS / Linux. Compressed rollouts use Node's zstd support with a `zstd` CLI fallback.

## Install

Download [the v0.1.10 package](https://github.com/kermars39-web/dsh-conversation-import/releases/download/v0.1.10/dsh-conversation-import-0.1.10.tgz).
Extract it, then select the extracted `package` directory in Plugin Manager. To use a source checkout instead, run

```text
plugin_manager install_bundle  target=<absolute path to this repository>
```

or via the Plugin Manager UI: **插件 → 添加插件 → 本地目录**.

Restart or reload the page after installing; the entry appears under the sidebar's **More** menu.

## Use

1. Sidebar → **More → 导入**.
2. Paste a deep link, or pick a row from **Recent conversations** (grouped by folder).
3. **Read conversation** checks the title, original directory, target workspace and size.
4. **Import locally**, then **Open conversation**.
5. Optional: in the **Sync** card, keep the per-conversation switch on to receive new turns, or turn
   it off before you continue the conversation here.

## How it works

1. `index.js` (Host half) locates the newest rollout file for the thread id, decompresses it when
   needed and parses `session_meta`, `task_started` / `task_complete`, `item_completed` and
   `response_item` records.
2. Turns with no user prompt (ambient UI state or self-triggered) are folded into the previous turn;
   only finished turns are imported so the tail can be synced once it completes.
3. The importer maps supported tools to native events. It can include completed MCP calls,
   their arguments and text results. Supported user images and screenshots from ImageView tools
   are stored in the local Harness attachment store. Review sensitive conversations before importing.
4. The Host half writes a native session log through `ctx.sessionPersistence` (append-only, chunked),
   reads it back to verify the format, then attaches the Session to the workspace for the original
   directory.
5. `client.js` (Client half) registers the panel behind the sidebar's **More** menu and renders the
   import page with theme tokens only.

## Sync semantics

- Polls every 60 seconds; a source file whose mtime did not change is not parsed again.
- Only **completed** turns are appended, using a `syncedTurns` watermark; event sequence and time
  continue from the existing log.
- If the Session is **open**, the new turns are appended through the live Session, so they appear in the
  open conversation immediately; while the conversation is generating, the check waits for the next tick.
  A closed Session is appended through its log writer (with a cheap ownership probe first).
- **Divergence guard**: if the Session already contains turns beyond the last sync (you continued it
  locally), auto-sync pauses for that conversation and the UI says so. Re-enabling the per-conversation
  switch is an explicit override.
- Single-direction only: the source thread is never modified.

## Security & privacy

- DSH 0.3 checks the request origin and credentials in WebServer. The importer accepts only a live owner identity supplied by the host. DSH 0.2 continues to check requests through `ctx.connection.requestRejection`. Missing admission services fail closed.
- The recent picker scans local rollout paths and the session index. It checks timestamps for visible candidates and their duplicates, then reads directory hints for up to 12 results. With native zstd streaming, the picker looks for the directory hint in the first 16,384 UTF-16 code units of decoded text. Import and sync still read the selected conversation.
- An import writes a local Harness Session, stores supported images through Harness, links the Session to its workspace when possible, and updates plugin state in `~/.dsh/codex-importer/imports.json`.
- The importer works locally. Continuing an imported Session with a model is a separate action governed by your Harness settings.
- The optional “hide external tool names” switch rewrites visible message text only; tool arguments
  and outputs keep the original content.

## Known limitations

- Import is a snapshot; the last (still generating) turn is imported by a later sync.
- Images the user attached are imported as native image blocks: bytes are committed to the Harness
  attachment store (normalized, content-addressed, so repeats cost one object) and the generated attachment
  preamble (file lists, temp paths, `<image>` tags) is stripped from the text. Screenshots the agent viewed
  through tools (`ImageView` items) are imported by default as `read_image` tool cards with the real image
  content; attachments are content-addressed, so repeated views share one object. Conversations imported
  before this feature should be re-imported (再导入一份) to get their attachments.
- Threads split across several rollout files use the newest segment; multi-segment merging is planned.
- Sync waits for an active generation to finish before appending new turns to an open Session.
- Windows is untested.

## 中文说明

在左侧栏选择「更多 → 导入」，粘贴 Codex 对话链接，或从最近会话里选择一条。插件按原工作目录关联本地 Harness 会话。源对话保持不变，多段记录只读取最新一段。

导入时，支持的用户图片和 ImageView 截图会保存到 Harness 本地附件库。部分已完成的 MCP 调用会带入参数和文本结果。导入前请核对敏感内容。继续使用模型对话时，数据处理遵循你的 Harness 配置。

开启自动同步后，插件每 60 秒检查一次，只追加已完成的轮次。已打开的会话可以直接看到追加内容。回答生成期间会等待下一次检查。若在 Harness 里继续了对话，该会话的同步会暂停。

## License

MIT

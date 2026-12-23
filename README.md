# ink-mist-memory

墨嵐記憶庫的自動注入器：記憶庫是一個 markdown 資料夾，格式見〈記憶庫格式〉。Claude Code、Codex、Antigravity CLI（agy）或 opencode 開 session 或送出提示時，由 hook 把相關記憶直接放進 context，agent 不必自己去讀記憶庫。

```
agent ──hook──▶ node dist/hook.js --platform <平台> --memory-root <記憶庫路徑>
                        ├─ SessionStart：preferences.md、conduct.md 全文＋讀取通則，resume 以外重置該 session 的去重
                        └─ UserPromptSubmit：依工作目錄、名稱與 alias、任務類型關鍵字挑出記憶條目
                           同一 session 去重；每次至多 30 條、10,000 字元；完全沒命中時注入一次精簡索引
```

比對只看使用者實際輸入：subagent 回報、背景任務通知、Orca 訊息與系統提示、Claude Code 的 hook 失敗回報不觸發注入；Orca 派工的任務內容由 coordinator 撰寫，只依工作目錄比對；網址與檔案路徑不參與比對。Orca 訊息依其慣例整類辨認：開頭的 `[…]` 標頭，加上它帶的 `<<<…>>>` 區塊或夾在下一個標頭之前的內文。帶 `repos` 的專案檔，其任務類型條目只在工作目錄屬於該專案時注入。

純英數的名稱與 alias 要以單字為界才算命中（`sso` 不命中 `accessories`）。一次提示的名稱命中超過 2 個檔案或資料夾時，多半是貼上的內容或機器訊息，名稱訊號整批不注入。

兩個檢查工具（需先 build）：

- `node dist/lint.js --memory-root <記憶庫> [--json]`：用注入器同一套解析器檢查記憶庫，回報 frontmatter、aliases、repos、資料夾子檔清單、頂層 `[why]`、條目數與時間敘述等問題；有 error 時 exit 1。
- `node dist/report.js --memory-root <記憶庫> [--days N]`：注入紀錄的健康報告，含失敗率與原因、耗時、注入量，以及用目前規則重新比對後仍會靠名稱命中的重複開頭（漏網的機器訊息格式）。「異常」一節只列超過門檻的項目。

注入出錯、崩潰或超過 5 秒時，改為輸出失敗通知，請 agent 照 `AGENTS.legacy-read.md` 自己讀記憶。逾時且起步超過 500 ms 時視為電腦負載高，通知改為說明記憶系統沒有故障，agent 不必向使用者提起；session 開始時仍要求先讀必載檔。每次呼叫都在 `<記憶庫>/_injection-log/` 寫一筆紀錄，失敗的紀錄以 `failure_kind` 區分 `busy`（負載高）與 `other`。

## 記憶庫格式

```
<記憶庫>/
├─ AGENTS.md               # 讀寫規則；須含「讀取通則」一節與任務類型表
├─ AGENTS.legacy-read.md   # 注入失敗時 agent 改照它自行讀記憶
├─ preferences.md          # session 開始時全文注入
├─ conduct.md              # session 開始時全文注入
├─ areas/
│  ├─ my-app.md            # 一般記憶檔
│  └─ homelab/             # 資料夾型：_index.md 代表整個資料夾
│     ├─ _index.md
│     └─ access.md
├─ topics/ people/ ...     # 其餘 .md 都參與比對，資料夾名不限
├─ history/ reports/       # 不參與比對，agent 需要時自行查閱
└─ _injection-log/         # 注入紀錄，自動建立
```

`AGENTS.md` 只有兩處會被程式讀取，其餘內容由你自訂：

- 二級標題「讀取通則」一節，可帶前置編號（如 `## 0. 讀取通則`），session 開始時注入，告訴 agent 怎麼使用注入的記憶。
- 第一個表頭含「任務類型」與「提示關鍵字」兩欄的表格，關鍵字以頓號分隔：

  | 任務類型 | 提示關鍵字 |
  |---|---|
  | commit | commit、提交 |
  | 部署 | 部署、deploy、上線 |

記憶檔：

```markdown
---
name: my-app
description: my-app 專案的決策與習慣
aliases: [我的 app]
repos: [~/github/my-app]
version: 2026-11-20T12:00:00Z
---

- [stated] 資料庫遷移一律用 migration 檔，不手動改 schema
  - 子項目跟著父項一起注入
- [stated] 說完成時附上測試輸出
  - [why] 防模型沒跑驗證就宣稱完成；模型回報完成時固定附證據後可拿掉

## 任務：部署

- [stated] 部署前先在 staging 跑過 smoke test
```

- `name` 必填，缺少或 frontmatter 無法解析的檔會跳過；`description` 用於沒命中時的精簡索引；`aliases`、`repos` 供名稱與工作目錄比對；`version` 用於超過上限時的取捨，新的優先。
- 條目是以 `[stated]`、`[inferred]` 或 `[ref]` 開頭的頂層列表項目，連同其下子項；段落、表格與沒有標籤的列表不會被注入。
- `[why]` 子項寫規則的原因，供判斷邊界情況與這條規則是否還需要；只能當子項，頂層的 `[why]` 不是條目，lint 回報 error。
- `## 任務：<類型>` 標題下的條目在提示含該類型關鍵字時注入，類型須在任務類型表內。
- 資料夾型 `areas/<name>/` 以資料夾名與 `_index.md` 的 `aliases`、`repos` 參與比對，命中時注入整個資料夾；子檔的 `aliases`、`repos` 不生效。

## 環境需求

- Node.js 22 以上
- pnpm 11

## 安裝與建置

```sh
pnpm install
pnpm build
```

`pnpm build` 編譯 `dist/hook.js`，並從 [hook 宣告](hook-declaration.json) 產生 Claude Code 插件的 `hooks/hooks.json`。hook 啟動時直接執行 `node`，以壓低啟動時間。

## Hook 宣告

[`hook-declaration.json`](hook-declaration.json) 的 `version` 是格式版本，結構見 [JSON Schema](hook-declaration.schema.json)。`entrypoint` 是相對於宣告檔所在目錄的建置產物路徑，`parameters.memoryRoot` 是必填的記憶庫目錄。每個 `platforms` 項目以原生事件名稱為 `events` 的鍵，值是 matcher group 的設定。`handler` 定義這些事件共用的 `type`、`command`、`args`、`timeout`，以及 Codex 的 `additionalContextLimit`。

手動展開時，從 `platforms` 取出目標平台，將 `handler.args` 中的 `{{entrypoint}}` 換成建置產物的絕對路徑，將 `{{memoryRoot}}` 換成記憶庫的絕對路徑。每個展開的元素仍是一個參數。對 `events` 中的每個事件，在目標設定的 `hooks` 下以事件名稱為鍵加入一個 group。保留 group 的 `matcher` 欄位，若原本沒有便省略，並在 group 的 `hooks` 陣列放入展開後的 `handler`。依目標平台套用下方的指令格式，已有的 hook group 可保留。

## 接上 Claude Code

### 以插件安裝

repo 根目錄本身就是插件，也是只含這個插件的 marketplace（`.claude-plugin/`）。建置後在 Claude Code 執行：

```
/plugin marketplace add <repo 路徑>
/plugin install ink-mist-memory@ink-mist
```

安裝時會要求填記憶庫路徑 `memory_root`。建置時，`{{entrypoint}}` 會換成以 `${CLAUDE_PLUGIN_ROOT}` 為根的路徑，`{{memoryRoot}}` 會換成 `${user_config.memory_root}`，由 Claude Code 在執行時代入。從本機路徑加入的 marketplace 原地載入，`pnpm build` 後下個 session 即生效；請先在本機建置再安裝。

### 手動接 hook

在 [hook 宣告](hook-declaration.json) 選 `platforms.claude-code`，依〈Hook 宣告〉展開後加入 `~/.claude/settings.json`。Claude Code 支援 exec 格式，直接使用 `command` 與 `args` 欄位。手動設定與插件安裝擇一即可。 [Claude Code hooks 官方文件](https://code.claude.com/docs/en/hooks)

- `--memory-root`：記憶庫路徑。無法在 hook 指令帶參數時改設環境變數 `INK_MIST_MEMORY_ROOT`；兩者都有時以參數為準，都沒有時注入「記憶庫路徑未設定」的失敗通知。
- 環境變數 `INK_MIST_MEMORY_DISABLED` 設為 `1` 時，整支 hook 只輸出平台的空內容：不讀記憶庫、不寫注入紀錄與 session 狀態，也不送失敗通知；其他值與未設定相同。用於測試或評測時讓單次執行收不到記憶，例如 `INK_MIST_MEMORY_DISABLED=1 claude`。各平台都適用。
- `--platform` 用來選擇 hook 平台，支援 `claude-code`、`codex`、`antigravity` 和 `opencode`，預設為 `claude-code`。
- `timeout` 要大於 5 秒，讓程式自己的逾時先生效。
- session 去重狀態放在 `%LOCALAPPDATA%/ink-mist-memory/sessions/`，可用環境變數 `INK_MIST_SESSION_DIR` 改位置。
- 記憶庫的解析結果快取在 `%LOCALAPPDATA%/ink-mist-memory/cache/`，記憶檔、`AGENTS.md` 或程式本身變動時自動重新解析；可用環境變數 `INK_MIST_CACHE_DIR` 改位置。

只想在單一 session 試用時，把展開的設定放進另一個 JSON 檔案，再以 `claude --settings <檔案>` 啟動。

讀取交給 hook 之後，全域指示 `~/.claude/CLAUDE.md` 只需要告訴 agent 何時寫入記憶、寫入前先讀 `AGENTS.md`。

## 接上 Codex

執行 `pnpm build`，在 [hook 宣告](hook-declaration.json) 選 `platforms.codex`，依〈Hook 宣告〉展開後加入 `~/.codex/hooks.json`。若有設定 `CODEX_HOME`，使用該資料夾下的 `hooks.json`。

Codex 的 `command` 接受 shell 指令字串。依執行 hook 的 shell 逐一引用或跳脫執行檔和展開後的各個參數，再以空格串接成 `command`，省略 `args` 欄位。路徑含空格或 shell 特殊字元時，仍須讓每個路徑以單一原樣參數傳入 Node。保留 `timeout` 與 `additionalContextLimit`。

Codex 預設啟用 hooks。啟動 Codex CLI 後，開啟 `/hooks`，確認兩個 hook 的指令並標為信任，再開新 session 驗證 `SessionStart`。修改 hook 定義後需重新信任。[Codex hooks 官方文件](https://learn.chatgpt.com/docs/hooks)

開啟 Codex 內建記憶功能（`[features] memories = true`）時，Codex 會在記憶資料夾（`$CODEX_HOME/memories` 或 `memories_v2`）派出整理 agent；工作目錄在這兩個資料夾內的 session 不注入，紀錄的 `notes` 會標明略過原因。

宣告的 `additionalContextLimit` 替提示注入及 session 開始時的必載內容保留 token 空間。若超過該上限，Codex 會改送預覽。

## 接上 Antigravity CLI（agy）

執行 `pnpm build`，在 [hook 宣告](hook-declaration.json) 選 `platforms.antigravity`，依〈Hook 宣告〉展開後加入 `~/.gemini/config/hooks.json`。這個檔的最外層是 hook 名稱，`SessionStart` 與 `PreInvocation` 的陣列直接放 handler，不用 `PreToolUse`、`PostToolUse` 那種 matcher group；`command` 是 shell 指令字串，Windows 上由 `cmd /c` 執行：

```json
{
  "ink-mist-memory": {
    "SessionStart": [
      { "type": "command", "command": "node <repo>/dist/hook.js --platform antigravity --memory-root <記憶庫>", "timeout": 10 }
    ],
    "PreInvocation": [
      { "type": "command", "command": "node <repo>/dist/hook.js --platform antigravity --memory-root <記憶庫>", "timeout": 10 }
    ]
  }
}
```

agy 沒有送出提示的事件，改用每次呼叫模型前的 `PreInvocation`，只在每回合第一次呼叫時注入，其餘直接略過、不寫紀錄。agy 也沒有壓縮事件，對話壓縮後去重不會重置。[Antigravity hooks 官方文件](https://antigravity.google/docs/hooks)

## 接上 opencode

需要 opencode v2。opencode 的 hook 是在行程內執行的插件，不在 hook 宣告內。執行 `pnpm build`，在 `~/.config/opencode/opencode.jsonc` 加入：

```json
{
  "plugins": [
    { "package": "<repo>/dist/opencode", "options": { "memoryRoot": "<記憶庫>" } }
  ]
}
```

插件會另開 `node` 執行 `dist/hook.js`，`node` 須在 PATH 內。必載內容放進 system，相關記憶存在該則訊息的 metadata，呼叫模型時才接上，所以對話畫面看不到注入的文字。壓縮對話時重置去重；子 agent 的 session 不注入。[opencode 插件官方文件](https://opencode.ai/v2/docs/build/plugins/server)

還沒安裝 hook 的 agent 可在全域指示裡要求開工時照 `AGENTS.legacy-read.md` 自行讀記憶。

## 手動測試

```sh
echo '{"hook_event_name":"UserPromptSubmit","session_id":"try","cwd":"<專案路徑>","prompt":"幫我 commit 一下"}' \
  | node dist/hook.js --memory-root <記憶庫路徑>
```

## 開發

```sh
pnpm test   # vitest
pnpm lint   # ESLint
```

## 程式結構

比對核心與平台無關，各 agent 平台只差在 hook 的輸入輸出格式，由 `src/platforms/` 下的轉接層處理：

- `src/platforms/`：平台轉接層，把原生事件（如 Claude Code 的 `UserPromptSubmit`）對應到核心事件（`session-start`、`prompt-submit`），並決定輸出格式與單次注入的字元上限。接新平台時新增一個轉接層檔並列進 `PLATFORMS`。
- `src/opencode/`：opencode 插件，把 session hook 轉成對 `dist/hook.js` 的呼叫。
- `src/shell/`：hook 共用外殼：5 秒逾時、worker、截斷、去重、失敗通知與注入紀錄。
- `src/handlers/`、`src/match/`、`src/memory/`：依核心事件產出注入內容：讀記憶庫、比對、排序。

## 授權

MIT，見 `LICENSE`。

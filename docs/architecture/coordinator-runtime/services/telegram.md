# Telegram service

The Telegram service gives an agent a Telegram bot of its own. A message from a chat the agent lists goes into its inbox, with its files, and so does a tap on a button under the bot's message. The agent answers through the service, which calls Telegram's Bot API with the bot's token, so no agent holds it.

The code is `src/coordinator-runtime/services/telegram/`. The model's instructions are the `telegram` skill, [`src/agent-runtime/pi/pi-package/skills/telegram/SKILL.md`](../../../../src/agent-runtime/pi/pi-package/skills/telegram/SKILL.md).

## Set up a bot

1. Make a bot with [@BotFather](https://t.me/BotFather) for the agent, and put its token in `agentx/.env` under the variable its `botToken` names, such as `TELEGRAM_BOT_TOKEN_MAIN=...` for `main`.
2. Start `agentx serve` again. It needs the project's `publicUrl`, with `/services/telegram/` forwarded to it from the internet, as `agentx server` and `agentx dev` do. When it cannot set the bot up, it logs `Service "telegram" is off` and why.
3. Write to the bot from each chat the agent should hear, such as the developer's chat. The log gives the id of each chat it dropped: set it in `agentx/.env` under the variable the agent's `chats` names, such as `TELEGRAM_DEVELOPER_CHAT_ID`, or list it in `chats` ([config](#config)), and start `agentx serve` again. A private chat's id is the person's Telegram user id; a group's is negative.

In a group, the bot gets only commands and replies to it, unless you turn its privacy mode off with @BotFather's `/setprivacy`.

## Config

In [`agentx.json`](../runtime.md#agentxjson), each agent's bot in [its block](services.md#an-agents-blocks):

```json
"publicUrl": "$AGENTX_PUBLIC_URL",
"agents": {
	"main": { "services": { "telegram": { "botToken": "$TELEGRAM_BOT_TOKEN_MAIN", "chats": [123456789] } } },
	"support": { "services": { "telegram": { "botToken": "$TELEGRAM_BOT_TOKEN_SUPPORT", "chats": ["$SUPPORT_CHAT"] } } }
},
"services": {
	"telegram": {}
}
```

| Key | Default | Meaning |
|---|---|---|
| `agents.<agent>.services.telegram.botToken` | none | The bot's token, from @BotFather, named as a `"$NAME"`. Each agent needs a bot of its own |
| `agents.<agent>.services.telegram.chats` | required | The ids of the chats the agent hears and may write to, as numbers, text or `"$NAME"`s. It may be empty; the service logs a bot that has no chat |
| `services.telegram.apiUrl` | `https://api.telegram.org` | Another address of the Bot API, such as a Bot API server of one's own |

The project's `publicUrl` is where Telegram sends. The service needs it once a token has a value.

`agentx init-agent` gives each new agent a block with `"botToken": "$TELEGRAM_BOT_TOKEN_<AGENT>"`, its name in capitals with `_` for `-`, and `"chats": ["$TELEGRAM_DEVELOPER_CHAT_ID"]`, the developer's chat, one for the project. Its `promptVars` has `"developerChat": "$TELEGRAM_DEVELOPER_CHAT_ID"`, so [its prompt](../../agent-runtime/pi-package.md#your-developer) names the chat. A new agent has no bot until its token has a value, and hears no chat until the developer's has a value or another is listed.

- **A chat's id** is in the log. A message from a chat the agent does not list is dropped with `telegram: a message to agent main from chat 222, which it does not list, is dropped.`
- **An agent without a bot**, one with no block or whose token has no value, is left out alone. The other bots work, and its calls answer 404 with why.
- **The service is off** ([what that means](services.md#how-the-coordinator-runs-a-service)) when a token has a value and the project has no `publicUrl`, when an agent with a block is not one the coordinator runs or its `chats` is not a list of ids, when two agents have the same token, and when Telegram refuses a token or still cannot be reached after the tries [below](#how-it-works).
- **A bot sends to one address**, the one the last start set. So each machine needs bots of its own ([`agentx dev`](../../cli.md#agentx-dev)).

## Routes

| Route | Who | Takes | Answers |
|---|---|---|---|
| `POST /services/telegram/<agent>` | public: Telegram, with the bot's secret token in the `X-Telegram-Bot-Api-Secret-Token` header | An update of the agent's bot | 200 `{ "event" }`, `{ "album" }` or `{ "ignored" }`; 401 without the secret token; 404 for an agent with no bot; 503 when the event could not be written, so Telegram sends the update again |
| `POST /services/telegram/bot/<method>` | an agent | The parameters of the Bot API's `<method>`, as Telegram names them, and `files` for an upload | 200 `{ "result" }`, Telegram's result; 400 for a call the service does not make; 404 for an agent with no bot; 502 with Telegram's refusal, or with why Telegram could not be reached |

The model calls `bot/<method>` with its [`service` tool](../../agent-runtime/pi-package.md#services), and a workflow with [`ctx.service`](../../agent-runtime/workflows.md#the-script). Any method works, such as `bot/sendMessage`, but:

- **Six methods are refused**, as they would move, read or end the bot's updates: `setWebhook`, `deleteWebhook`, `getWebhookInfo`, `getUpdates`, `logOut` and `close`.
- **`chat_id` must be one of the agent's `chats`.**
- **An upload** names its file in a parameter as `attach://<name>`, and gives its path in `files`: `{ "<name>": "<path>" }`. The path is from the agent's directory, and the file must be [the agent's own](services.md#a-file-an-agent-names).

## How it works

**At start**, the service calls Telegram's `setWebhook` for each bot. The address is `<publicUrl>/agentx/services/telegram/<agent>`, the updates are `message` and `callback_query` only, and the secret token is made from the bot's token, so it needs no setting. Then it calls `getMe` for the bot's username, as a mention of the bot is only the text `@<username>`. A `setWebhook` or `getMe` that does not reach Telegram is tried again three times, 0.5, 2 and 5 s apart. No other call to Telegram is tried again, as a message could go out twice.

**A message:**

1. It is dropped when its chat is not one the agent lists, or when it has no text, caption or file, such as a pin or a person who joined.
2. Its files are downloaded: the largest size of a photo, and a document, audio, video, voice note, video note, animation or sticker. Each has the name Telegram gives it, such as `file_3.jpg`, with a number first when two have the same name. A file that cannot be downloaded, such as one over the Bot API's 20 MB, is a line in the content instead, and the message still arrives.
3. It is [delivered](../agents.md#delivering-an-event), its content the text or caption, then those lines, with its files and the key `telegram:<update_id>`, so an update Telegram sends again is one event. It names no thread, so the agent's [router](../../agent-runtime/events.md#routing) picks one.

**An album** comes from Telegram as one message per photo or file. The service makes it one event:

1. It answers each part at once and starts its download, so Telegram sends the next part.
2. Once no part has come for 2 s and the files are in, it delivers one event: the parts' text and files in the order they were sent, with the metadata of the first part, the `reply-to` of a part that is a reply, and `mentions-bot` when a part tags the bot.
3. It drops a part Telegram sends again in the next 10 minutes. A new part that comes after the album went in is an event of its own.

When `agentx serve` stops, the albums on their way in are delivered first.

**A tap** on an inline button under the bot's message:

1. The service answers it with `answerCallbackQuery`, so the button stops spinning.
2. It is dropped when its chat is not one the agent lists, or when Telegram no longer gives the message.
3. It is delivered as an event, with the button's text as its content.
4. The service takes the buttons off the message, so each question is answered once, and adds `✅ <from>: <the button's text>` under the message's text. A message without text, such as a photo, only loses its buttons.

**The event** has the fact `agentX-Service: telegram` and this metadata ([an event](../../agent-runtime/events.md#an-event)):

| Metadata | Holds |
|---|---|
| `source` | `telegram` |
| `chat`, `chat-type` | The chat's id, and its type, such as `private` or `supergroup` |
| `from`, `from-id` | Who wrote or tapped: `@username`, or the name, and the user's id |
| `message-id` | The message's id. For a tap, the message the button is on |
| `topic` | In a forum topic, the topic's id, Telegram's `message_thread_id`. None in the General topic |
| `reply-to`, `reply-to-bot` | For a reply, the id of the message it answers, and whether that message is the bot's, so a router can tell an answer to the bot from people's talk |
| `mentions-bot` | `true` when the text or caption tags the bot by its `@username`, in any case, so a router can tell a message to the bot without knowing its name. None otherwise |
| `album` | For an album, its `media_group_id` |
| `button` | For a tap, the button's `callback_data` |

**A call to the Bot API** goes to Telegram as the agent's bot, and Telegram has 90 s to answer. An error is Telegram's own description, or says that Telegram could not be reached. It never holds the address, which holds the token. A connection whose TLS handshake the network resets is made again with classical key exchange, and the log says so.

**The service keeps no file of its own.** The bots are made from the config at each start, and an album on its way in is in memory. A message's files are in its event's folder ([the inbox](../../agent-runtime/events.md#the-inbox)).

## Limits

- **Only messages and taps reach an agent.** Any other update, such as an edited message or a poll's answer, does not.
- **A call is held to the agent's chats by `chat_id` alone.** A method that names a chat in another parameter, such as `from_chat_id`, or names none, is not.
- **An agent cannot download a file from Telegram**, as the address holds the token. A message's files come with its event.
- **A file that fails to download is not tried again.**
- **An album is answered before it is delivered.** One the inbox cannot take, in three tries a second apart, is lost, with a log line. So is one on its way in when `agentx serve` is killed.
- **A button answers once.** Buttons that stay, such as a menu, are not possible. Two taps made before the buttons are off are two events.
- **The service never takes a bot's webhook away**, at a stop or when its agent leaves the config. An update for an agent with no bot gets 404.

# Telegram

A [service](../../README.md#services) of the coordinator: it gives agents Telegram bots, one per agent. A message a person sends an agent's bot, from a chat the agent lists, goes into the agent's inbox, and so does a tap on a button the agent put under its message; the agent answers, and does anything else its bot can, by calling Telegram's Bot API through the service, which holds the bot's token ([D72](#d72), [D115](#d115)). Code: `src/coordinator-runtime/services/telegram/telegram.ts`.

## Setup

- **Config**, in `agentx.json`: the agents with a bot, each with its bot's token, `botToken`, and the ids of the chats it takes messages from, and `publicUrl`, where Telegram sends. `init-agent` lists each new agent with `"$TELEGRAM_BOT_TOKEN_<AGENT>"`, the agent's name in capitals with `_` for `-`, and no chats, and `remove-agent` takes it off.

  ```json
  "publicUrl": "$AGENTX_PUBLIC_URL",
  "services": {
  	"telegram": {
  		"agents": {
  			"main": { "botToken": "$TELEGRAM_BOT_TOKEN_MAIN", "chats": [123456789] },
  			"support": { "botToken": "$TELEGRAM_BOT_TOKEN_SUPPORT", "chats": [-1001234567890] }
  		}
  	}
  }
  ```

  `apiUrl`, which may be left out, is another address of the Bot API, such as a Bot API server of one's own; the tests point it at a fake.
- **Secrets:** each agent's bot token, the value of its `botToken`, which the project's developer sets in the coordinator's environment or `agentx/.env`. Each agent needs a bot of its own, and no agent holds a token.

`onStart` checks the config, and calls Telegram's `setWebhook` for each bot, with `<publicUrl>/services/telegram/<agent>`, only `message` and `callback_query` updates, and the bot's secret token: an HMAC-SHA256 of the bot token, so it needs no setting of its own and only the token's holder can make it. A `setWebhook` that does not reach Telegram, such as one whose connection drops, is tried again three times, 0.5, 2 and 5 s apart ([D133](#d133)). An agent whose `botToken` has no value has no bot, and the others go on. Without `publicUrl` while an agent has a token, with an agent the coordinator does not run, a listed agent without `chats`, two agents with the same token (a bot has one webhook, so the second would take the first's messages), or a token Telegram refuses, the service is off.

## The Bot API for the agent

`POST /services/telegram/bot/<method>`, an agent route ([D114](../../README.md#d114)): the calling agent's processes call any method of Telegram's Bot API as the agent's bot ([D115](#d115)). The model calls it with its `service` tool, a workflow with `ctx.service("telegram", "bot/<method>", { … })`.

1. **Finds the bot** of the agent the token names. An agent without one, which `services.telegram` does not list or whose `botToken` has no value, gets 404, which says that the project's developer sets the token in `agentx/.env`.
2. **Refuses**, with 400, the methods that would move or read the bot's updates or log it out: `setWebhook`, `deleteWebhook`, `getWebhookInfo`, `getUpdates`, `logOut` and `close`.
3. **Reads the body**, the method's parameters as Telegram names them. A `chat_id` must be one of the chats the agent lists, or 400.
4. **Uploads** the files the body names: a parameter gives a file as `attach://<name>`, as the Bot API has it, and `files` gives each name its path, `{ "<name>": "<path>" }`, from the agent's directory. Each must be inside that directory or its storage ([D117](../../README.md#d117)). With files, the call goes to Telegram as a form, each parameter that is an object as JSON.
5. **Calls** Telegram, on connections of the service's own ([D134](#d134)), waiting up to 90 s, and answers 200 `{ "result" }` with Telegram's result, such as the sent message, or 502 with Telegram's description of its refusal, or with why Telegram could not be reached: no answer in 90 s, or the network's code alone, such as `ECONNRESET`. An error never holds the address, which holds the token.

## Messages

`POST /services/telegram/<agent>`, public:

1. **Checks** that the agent has a bot and that `X-Telegram-Bot-Api-Secret-Token` is the bot's secret token. Otherwise 404, or 401.
2. **Ignores**, with 200, an update that is neither a message nor a [tap](#button-taps), a message from a chat the agent does not list, with a log line, and a message with no text and no file, such as a pin or a member who joined, which would cost a model run for nothing.
3. **Downloads** the message's files into the event: the largest size of a photo, and a document, audio, video, voice note, video note, animation or sticker, each by the name Telegram gives it, such as `file_3.jpg`, with a number first should two have the same name. A file the Bot API will not give, such as one over 20 MB, is said in the content instead, so the message still arrives and holds up none after it.
4. **Delivers** with `context.deliver`, with no thread, so the agent's router picks one:
   - key `telegram:<update_id>`, so an update Telegram sends again is one event;
   - content: the message's text or caption, then a line for each file that could not be downloaded, and the files line;
   - metadata `source: telegram`, `chat` (its id), `chat-type`, `from` (`@username`, or the sender's name), `from-id` and `message-id`, with the fact `agentX-Service: telegram`;
   - for a reply, also `reply-to`, the id of the message it answers, and `reply-to-bot`, whether that message is the bot's: the bot's user id is the part of its token before the colon. A router can then send answers to the agent and leave people's talk among themselves elsewhere.
   - in a topic, of a forum supergroup or of a private chat with the bot, also `topic`, the topic's id (`message_thread_id`), so the agent answers there and a router can give each topic a thread. Only a message with `is_topic_message` has one, as `message_thread_id` may name a reply thread instead, and a message in a forum's General topic has none. A topic's message may name the topic's first message, the one that says the topic was made, as the one it answers; that is no reply, so it has no `reply-to`.
5. **Answers** 200 with the event's id once it is in the inbox, and 503 when it cannot be written, so Telegram sends it again.

## Albums

Telegram sends an album, several photos or files sent together, as one message per photo or file, with the same `media_group_id`, and sends a chat's messages one at a time, each once the one before is answered. The service makes an album one event ([D93](#d93)):

1. **Answers** each part 200 at once, and starts downloading its files, so Telegram sends the next part. A part it has already, sent again, is dropped.
2. **Waits** until no part of the album has come for 2 s, and its files are in. A part that comes meanwhile restarts the wait.
3. **Delivers** one event: its parts' text and files in the order they were sent, a number first on a file whose name another part's file has; the metadata of its first part, with `album`, the `media_group_id`, and `reply-to` from a part that is a reply; key `telegram:<update_id>` of its first part. An event the inbox cannot take is tried three times, a second apart; then a log line says it is lost.
4. **Remembers** the album's parts for 10 minutes, and drops a part Telegram sends again. A part that comes after the album was delivered is an event of its own.

When `agentx serve` stops, the service delivers the albums on their way in before it stops; they wait in the inboxes for the agents' next start.

## Button taps

The agent asks a question with fixed answers on inline buttons, which it sends with `sendMessage`'s `reply_markup` ([D84](#d84)). A tap on one comes as a `callback_query` update to the same route, which the service:

1. **Answers** with `answerCallbackQuery` at once, so the button stops spinning. A second answer, to an update Telegram sends again, is refused, which does no harm.
2. **Ignores**, with 200, a tap on a message Telegram no longer gives (its `date` is 0), and one from a chat the agent does not list, with a log line.
3. **Delivers** it as a message: key `telegram:<update_id>`, content the button's text, metadata as a message's with `button`, the button's `callback_data`, and `message-id` the message the button is on. 503 when it cannot be written.
4. **Takes the buttons off** the message, so each question is answered once, and adds `✅ <from>: <button>` under its text, keeping its formatting, so the chat shows the choice. A message without text, such as a photo, or one too long to add to, only loses its buttons; when that fails too, a log line says the question can be answered again.

The harness prompt tells the agent that an event with `agentX-Service: telegram` is from Telegram, and to read the harness's `telegram` skill, which says it is a person's message or tap, to answer in its `chat` with the route `bot/sendMessage`, in its `topic` with `message_thread_id`, how to upload a file, and to put the answers to a question with fixed answers on inline buttons.

## Known limits

- Until sandboxes, an agent can read the bot tokens in `agentx/.env` as it reads any file of its OS user.
- In a group, a bot in Telegram's privacy mode, the default, gets only commands and replies to it.
- A file that fails to download for a passing reason, such as a network error, is not tried again.
- An album is answered before it is delivered, so one the inbox cannot take, or that is on its way in when `agentx serve` dies without stopping, is lost: Telegram does not send it again.
- An album's event comes 2 s after its last part. A part that comes more than 2 s after the one before, such as on a very slow link, is an event of its own.
- Updates are lost while `agentx serve` is down for longer than Telegram keeps them, 24 hours.
- A call is checked by its `chat_id` alone: a method that names a chat in another parameter, such as `from_chat_id`, or none, such as `setMyCommands`, is not held to the agent's chats.
- A file the agent downloads with `getFile` needs the token in its address, so the agent cannot fetch it; a message's files come with its event.
- Every inline button answers once: the service takes a message's buttons off at the first tap, so buttons that stay, such as a menu, are not possible. Two taps at the same moment, before the buttons are off, are two events.

## Decisions

<a id="d72"></a>
### D72. Telegram messages come in through a service, and the agent answers through the same service

- **Problem.** An agent cannot hear a Telegram chat by itself, and the model's answer, as text, reaches no one. A bot's token is the bot: whoever holds it reads its messages and writes as it.
- **Decision.** A service sets each listed agent's bot webhook at start, and delivers each message from the chats the agent lists, with its files, keyed by `update_id`. The agent answers in the chat by calling the service's Bot API route ([D115](#d115)). The token stays in `agentx/.env`, which `botToken` in `agentx.json` names, and the webhook's secret token is made from it.
- **Why.** One service holds the token for both directions, so no agent's process does, and nothing has to be connected anywhere else. Only listed chats reach the agent, so a stranger who finds the bot cannot run up model costs or speak to the agent. Files are in the event's folder, where the agent reads them as any event's files.
- **Rejected.** A tool in agentx's Pi package that sends with the bot token: the token would be in the agent's process by design. Anyone may write to the bot: anyone who finds it would reach the agent.

<a id="d115"></a>
### D115. One route passes any Bot API method through, save those that move the bot's updates, to the chats the agent lists

- **Problem.** An agent needs more of Telegram than sending text: albums, files, edits, deletes, topics, buttons. A route per method would be code for each, and would always lag the Bot API.
- **Decision.** `POST /services/telegram/bot/<method>` takes the method's parameters as its body and calls the Bot API as the calling agent's bot. It refuses `setWebhook`, `deleteWebhook`, `getWebhookInfo`, `getUpdates`, `logOut` and `close`, and a `chat_id` the agent does not list. A file goes by its path, named in a parameter as `attach://<name>`.
- **Why.** The Bot API is already one shape, a method and its parameters, so one route covers all of it, and the agent reads Telegram's own docs. The refused methods are the ones that would take the bot's messages away from the service or read them past the listed chats. The same chats that may write to the agent are the ones it may write to.
- **Rejected.** A list of allowed methods: every new method of the Bot API would need a release. Typed routes, such as `send-message` and `send-album`: more code, and less than the agent needs.
- **Consequence.** The check is by `chat_id` alone ([known limits](#known-limits)).

<a id="d133"></a>
### D133. At start, setWebhook is tried again while Telegram cannot be reached; no other call is

- **Problem.** A network that drops a connection now and then made `onStart`'s `setWebhook` fail, and a service that fails to start is off for the whole run, so Telegram's messages got 404.
- **Decision.** A `setWebhook` that fails to reach Telegram, a failure with a network code such as `ECONNRESET`, is tried again three times, 0.5, 2 and 5 s apart. A refusal from Telegram, a failure without a code, such as a bad address, and no answer in 90 s are not.
- **Why.** `setWebhook` does the same however often it is made. A refusal, or a bad address, fails the same way again.
- **Rejected.** Trying every call again: a connection dropped after Telegram took a `sendMessage` cannot be told from one dropped before, so the message could be sent twice.

<a id="d134"></a>
### D134. A TLS handshake with Telegram that is reset is made again with classical key exchange

- **Problem.** Node offers a post-quantum key share (X25519MLKEM768) in its TLS handshake, and a network that resets such handshakes to api.telegram.org failed about half of the service's calls with `ECONNRESET`.
- **Decision.** The service reaches Telegram with undici's `fetch` and an `Agent` of its own, closed in `onStop`, whose connector makes each connection with Node's key exchange and, when its handshake is reset, makes it again with `X25519:P-256:P-384`. `undici` is a dependency of agentx, as Node's own `fetch` takes no `Agent` of a version agentx can pin.
- **Why.** A handshake comes before any byte of a call, so a call made again this way never reaches Telegram twice, unlike trying the call again ([D133](#d133)). A connection that is not reset keeps the post-quantum key share, which Telegram supports.
- **Rejected.** Classical key exchange for every connection, with `tls.DEFAULT_ECDH_CURVE`: it would take the post-quantum key share from every connection of the coordinator, such as Composio's, which never failed.

<a id="d84"></a>
### D84. The agent asks a question with fixed answers on inline buttons, which the service closes at the first tap

- **Problem.** A person answers a question with a few fixed answers faster with a tap than by typing, and the agent should learn the answer once.
- **Decision.** The harness's `telegram` skill has the agent put the answers on inline buttons, with `sendMessage`'s `reply_markup`. The service takes `callback_query` updates too: it answers each tap, delivers it as an event with the button's text as content, then takes the message's buttons off and adds the choice under its text. The prompt rules out polls.
- **Why.** The buttons sit under the question, the chat shows the choice, and nobody answers twice. Only the service holds the bot token and gets the tap, so only it can answer the tap in time, before the button spins on, and close the question at once instead of waiting on a model run.
- **Rejected.** A reply keyboard, whose tap is a plain message, so it needs no change to the service: the keyboard sits under the input instead of the question, and the tap is a message in the chat. Polls: a `poll_answer` names no chat, so the service would have to know which chat each poll went to. Every option of the old harness's Telegram plugin, such as several answers, a question for one person or buttons that stay: no agent needs them yet.

### D93. An album is one event, gathered after each part is answered

- **Problem.** Telegram sends each photo or file of an album as a message of its own, so an agent answered an album of two photos twice, as if two people had each sent one.
- **Decision.** The service answers each part with a `media_group_id` at once, and gathers the parts in memory until none has come for 2 s and their files are in; it then delivers one event, keyed by its first part's update, with every part's text and files and `album` in its metadata. It drops a part it has, or delivered in the last 10 minutes, sent again, and delivers the albums on their way in when it stops.
- **Why.** Telegram sends the next part of an album only once the one before is answered, so the service can see the whole album only by answering each part before the album is delivered. Gathering in the service makes an album one event for every agent and router, which then need no rule of their own.
- **Rejected.** Holding each part's answer until the album is delivered: Telegram would wait to send the next part, and each part would go in alone. Delivering each part and merging them in the agent's queue, or in the agent's workflow: the queue knows nothing of Telegram, and every agent would need its own merge. Keying the event by `media_group_id`: a part that comes after the album was delivered would have the same key, and be dropped as the same event.

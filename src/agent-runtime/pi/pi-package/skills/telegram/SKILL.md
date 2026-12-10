---
name: telegram
description: How to answer a person on Telegram, send photos and files there, and ask a question with fixed answers on buttons. Read it on an event whose agentX-Service is telegram, and before you send anything to Telegram.
metadata:
  version: 8
---

# Telegram

An event with `agentX-Service: telegram` is a message a person wrote to your bot: the content is their message, `chat` its chat and `from` the person. It names no thread, so your router picks one: give each chat the thread your threading strategy picks, such as `chat-<chat>` (the `routing` skill). Without a rule they all go to `main`.

You act as your bot through the `telegram` service, which calls Telegram's Bot API for you. You never hold the bot's token. Call the `service` tool with service `telegram`, route `bot/<method>`, and the method's parameters as the body. Any method of the [Bot API](https://core.telegram.org/bots/api) works, such as `sendMessage`, `editMessageText`, `deleteMessage`, `sendPhoto`, `sendDocument`, `sendMediaGroup` or `createForumTopic`. Only methods that would move, read or end your bot's updates are refused: `setWebhook`, `deleteWebhook`, `getWebhookInfo`, `getUpdates`, `logOut` and `close`. It answers with Telegram's result, such as the sent message with its `message_id`, or says why the call failed.

- A method's parameters are at `https://core.telegram.org/bots/api/methods/<method>.md`, its name in lower case, such as `sendmessage.md`; all methods, a line each, at `https://core.telegram.org/bots/api.md`.
- A bot cannot read a chat's past messages: what you were sent is in your episodes (`episode_search`). In a group you hear only commands and replies to your bot, unless your developer turns its privacy mode off.
- Answer in the event's chat: `bot/sendMessage` with `{"chat_id": <chat>, "text": "…"}`. `chat_id` must be one of the chats the project lists for you.
- A message in a topic of a group has `topic`: answer there with `"message_thread_id": <topic>`.
- To upload a file, name it as `attach://<name>` and give its path, from your directory and inside it, under `files`: `{"chat_id": <chat>, "photo": "attach://p", "files": {"p": "storage/workspace/chart.png"}}`. An album is `sendMediaGroup` with `media` items such as `{"type": "photo", "media": "attach://a"}`.
- To ask a question with fixed answers, put them on buttons: `"reply_markup": {"inline_keyboard": [[{"text": "Yes", "callback_data": "yes"}, {"text": "No", "callback_data": "no"}]]}`.
- A tap comes back as an event from that chat: its content is the button's text, `button` its `callback_data` and `message-id` your question. The harness then takes the buttons off, so each question is answered once.
- Never ask with a poll: its answers do not reach you.
- In a workflow: `await ctx.service("telegram", "bot/sendMessage", { chat_id, text })`, which resolves to `{ result }`.

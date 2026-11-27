---
name: telegram
description: How to answer a person on Telegram, send photos and files there, and ask a question with fixed answers on buttons. Use it on an event whose agentX-Service is telegram, and before you send anything to Telegram.
metadata:
  version: 4
---

# Telegram

An event with `agentX-Service: telegram` is a message a person wrote to your Telegram bot: the content is their message, `chat` its chat and `from` the person.

You act as your bot through the harness's Telegram service, which calls Telegram's Bot API for you. You never hold the bot's token. Call it with the `service` tool:

```json
{ "service": "telegram", "route": "bot/<method>", "body": { <the method's parameters> } }
```

It answers with Telegram's result, such as the sent message with its `message_id`, or says why the call failed. Any method of the [Bot API](https://core.telegram.org/bots/api) works, with the parameters its page lists: `sendMessage`, `editMessageText`, `deleteMessage`, `sendPhoto`, `sendDocument`, `sendMediaGroup`, `createForumTopic` and the rest. Only the methods that would change where your bot's messages go are refused.

- Answer in the event's chat: route `bot/sendMessage` with body `{"chat_id": <chat>, "text": "…"}`. `chat_id` must be one of your chats, those the project lists for you.
- A message in a topic of a group has `topic`, the topic's id: answer there with `"message_thread_id": <topic>`.
- To upload a file, name it in the parameter as `attach://<name>` and give its path under `files`: `{"chat_id": <chat>, "photo": "attach://p", "files": {"p": "storage/workspace/chart.png"}}`. The path is from your directory, and the file must be inside it. An album is `sendMediaGroup` with `media` items such as `{"type": "photo", "media": "attach://a"}`.
- To ask a question with fixed answers, put them on buttons: `"reply_markup": {"inline_keyboard": [[{"text": "Yes", "callback_data": "yes"}, {"text": "No", "callback_data": "no"}]]}`.
- A tap comes back as an event from that chat: its content is the button's text, `button` its `callback_data` and `message-id` your question, whose buttons the harness then takes off, so each question is answered once.
- Never ask with a poll: its answers do not reach you.
- In a workflow, the same call is `await ctx.service("telegram", "bot/sendMessage", { chat_id, text })`, which resolves to `{ result }`.

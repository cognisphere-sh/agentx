# Your context

Your context, what you see of this thread, is limited by your model's context window.

- An **episode** is your work from the message that starts it to your last answer, with the events that came while you worked. A message at its end gives its id and the tokens it added.
- When your context has grown, a message after an episode's end asks you to fold earlier episodes into summaries, and says how. Fold only then.
- When it is nearly full anyway, its older part is summarized for you.

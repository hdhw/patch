The effort level decides how much code Patch reads and how many model passes it runs. It is not only a label on the same prompt.

<!-- EFFORT_TABLE -->

## Which one to choose

- **Instant** for small changes where you want an answer soon. It sees only the changed files, so it cannot know what a function in another file returns.
- **Standard** as the default. It reads the files your change imports.
- **Deep** for changes to shared code. It also reads the callers, uses three specialists (correctness, security, architecture) and tries to refute what they found.
- **Max** for changes where a mistake is expensive. Six reviewers work independently, then their findings are merged and checked again.

Higher levels take longer and use more tokens. After each review, Patch shows the time it took, the tokens the provider reported and the models that ran. The **Usage and analytics** page shows the median for each level in your own repositories.

## Where to set it

- As the default of a repository, in its settings
- In the repository, with `review.effort` in [.patch.yml](configuration.md)
- For one review, when you start it by hand

Deep and Max need a paid plan. On the Free plan, a review that asks for them runs at Standard, and the summary says so.

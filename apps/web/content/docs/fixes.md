A fix is an edit that Patch proposes and you approve. Nothing reaches GitHub before that.

## From a finding

Open a finding and choose the suggested fix. When the finding has no suggestion, Patch can write one. If no single edit would solve the problem, it says so and does not guess.

You see the lines before and after. Edit the replacement if you want, then choose how to apply it:

- **Post as a suggestion** adds a GitHub suggestion to the pull request. The author can commit it there. GitHub allows this only on lines that the diff shows.
- **Open a fix pull request** creates a new branch named `patch/fix-…` and opens a pull request into the branch you are working on. You need push access to the repository on GitHub.

## From chat

Ask for a change in [chat](chat.md). Patch shows it as the same kind of card, with the same steps.

## What Patch does not do

- It does not merge.
- It does not push to a branch that already exists.
- It does not apply an edit when the code has changed since the fix was written. You get a message, and can create a new fix.
- It does not write to forks. Use a suggestion there.

Patch is a GitHub App that reviews pull requests. Setting it up takes five steps, and nothing changes in your build.

1. **Sign in** with GitHub. This tells Patch who you are. It does not give it access to code.
2. Install the app on your account or organization, and choose the repositories. If you are not an owner of the organization, GitHub sends the owners a request.
3. Under **Settings**, [add your AI provider](providers.md) and a model. Patch has no model of its own, and your provider bills you directly.
4. Wait for the first index. Patch reads the default branch and records files, symbols and imports. You can follow it on the **Repositories** page.
5. Open a pull request. Patch reviews it and posts one GitHub review, with a summary and comments on the lines.

## Review a pull request that is already open

Go to **Pull requests** and choose **Load from GitHub**. Then choose **Review** next to the one you want and pick an effort level.

## Who can see what

You see a repository in Patch only when your own GitHub account can read it. Colleagues join your organization in Patch when they sign in and can read one of its repositories. Access is compared with GitHub when you sign in, and every ten minutes while you use Patch.

| Role | Can do |
|---|---|
| Member | Read and start reviews, dismiss findings, use chat, propose fixes |
| Admin | Also change repository settings, AI providers, retention and members, and read the audit log |
| Owner | Also change roles, manage billing and uninstall the app |

## Next

- [What happens in a review](reviews.md)
- [Set rules with .patch.yml](configuration.md)
- [What Patch stores](privacy.md)

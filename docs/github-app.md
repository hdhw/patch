# Create the GitHub App

Patch is a GitHub App. You create it once, on the account that runs the service. Replace `https://patch.example.com` with your own address.

## The quick way

```sh
node tools/create-github-app.ts https://patch.example.com "Name of your app"
```

It opens a page on your computer with one button. GitHub asks you to confirm, and the command writes the credentials to `.env`, together with new values for the secrets that are still empty. It needs Node.js 24 or newer and creates the app on your personal account. You can run it on your own computer and copy `.env` to the server.

## By hand

Open **GitHub > Settings > Developer settings > GitHub Apps > New GitHub App** (for an organization, start from its settings).

## Settings

| Field | Value |
|---|---|
| Homepage URL | `https://patch.example.com` |
| Callback URL | `https://patch.example.com/api/auth/github/callback` |
| Expire user authorization tokens | On |
| Request user authorization during installation | Off. When it is on, GitHub ignores the setup URL |
| Setup URL | `https://patch.example.com/api/install/callback` |
| Redirect on update | On |
| Webhook | Active |
| Webhook URL | `https://patch.example.com/webhooks/github` |
| Webhook secret | The value of `GITHUB_WEBHOOK_SECRET` |

## Permissions

Repository permissions, and nothing else:

| Permission | Access | Why |
|---|---|---|
| Contents | Read and write | Reads code. Writes only a new `patch/fix-…` branch, after a person approves the fix |
| Pull requests | Read and write | Reads changes and posts reviews |
| Metadata | Read | Always required by GitHub |

If you never want fix branches, set Contents to read. Reviews and suggestions keep working, and opening a fix pull request fails with a message.

## Events

Subscribe to **Pull request**, **Push** and **Repository**. GitHub sends installation events by itself.

Under **Where can this GitHub App be installed**, choose **Any account** if other people should use it.

## Copy the credentials

| On the page of the app | In `.env` |
|---|---|
| App ID | `GITHUB_APP_ID` |
| The last part of the public link, `github.com/apps/<this>` | `GITHUB_APP_SLUG` |
| Client ID | `GITHUB_CLIENT_ID` |
| Generate a new client secret | `GITHUB_CLIENT_SECRET` |
| Generate a private key, then `base64 -w0 file.pem` | `GITHUB_PRIVATE_KEY` |

Delete the downloaded `.pem` file after you have copied it.

## Check it

After the deployment, open **Advanced** on the page of the app. The first delivery, `ping`, should show status 202. A 401 means that the webhook secret differs.

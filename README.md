# n8n-nodes-apiforsocialmedia

n8n nodes for [API for Social Media](https://apiforsocialmedia.com). Publish and schedule posts on 13 social networks from any workflow, and look up public social posts and profiles.

Networks you can post to: Instagram, Facebook, TikTok, LinkedIn, X, YouTube, Reddit, Pinterest, Threads, Bluesky, Telegram, Snapchat and Google Business Profile.

You need an API for Social Media account with a plan. Sign up at https://app.apiforsocialmedia.com/sign-up.

## Install

In n8n, open **Settings**, go to **Community nodes**, select **Install** and enter:

```
n8n-nodes-apiforsocialmedia
```

## Credential

1. Open the API page of your dashboard: https://app.apiforsocialmedia.com/keys
2. Create an API key and copy it.
3. In n8n, add a credential of type **API for Social Media API** and paste the key.

n8n tests the key against `GET /account` when you save it.

## Nodes

### API for Social Media

| Resource | Operation | What it does |
| -- | -- | -- |
| Post | Create | Publish now, schedule for later or save a draft, on one or more channels |
| Post | Edit | Change the text, media, channels or time of a draft or a scheduled post |
| Post | Get | Get a post with its status and link on each channel |
| Post | Get Many | List posts, newest first, filtered by status |
| Post | Publish Now | Send a scheduled post now |
| Post | Retry | Send a failed post again to the channels where it failed |
| Post | Delete | Cancel a scheduled post or take a published one down where the network allows it |
| Post | Get Analytics | Likes, comments, shares and views per channel |
| Channel | Get Many | List the connected social accounts with their status |
| Channel | Get Connect Link | A link where the account owner connects a social account |
| Channel | Get Reconnect Link | A link to renew a channel whose authorization lapsed |
| Channel | Disconnect | Remove a connected channel |
| Social Data | Search Posts | Recent public posts for a handle, hashtag or keyword on up to 14 platforms |
| Social Data | Look Up Profiles | Profile and follower numbers for up to 5 handles |

Good to know:

- A channel is a social account connected to API for Social Media. Connect channels in the dashboard, or with **Channel > Get Connect Link**.
- **Post > Create** sends an idempotency key for every item, so a retried run never publishes the same post twice.
- Media is passed as public URLs. The file must stay reachable until the post is live.
- Social Data lookups spend API credits. Publishing does not.
- When the API refuses a request, the node shows the reason and the link that fixes it, for example the plan picker or Billing.

### API for Social Media Trigger

Starts a workflow when:

- a post went live (`publishing.post.published`)
- a post failed (`publishing.post.failed`)
- a channel lost its authorization (`publishing.channel.expired`)

The trigger creates the webhook for you when the workflow is activated and removes it when the workflow is deactivated. Every delivery is checked against its signature. Webhooks are only delivered to HTTPS addresses: n8n Cloud works as it is, a self-hosted n8n needs a public HTTPS address (`WEBHOOK_URL`).

## Example workflows

**RSS to social**

1. RSS Feed Trigger: a new item is published.
2. An AI step writes a caption from the title and the link.
3. API for Social Media, Post > Create: pick the channels, map the caption to **Text**.

**Sheet to schedule, with a failure alert**

1. Google Sheets Trigger: a new row with the text, an image URL and a date.
2. API for Social Media, Post > Create: map the text, add the image under **Media** and set **Schedule For** to the row's date.
3. In a second workflow, API for Social Media Trigger on **Post Failed** sends a Slack message with the network and the reason.

## Development

```
npm install
npm run build
npm run lint
node scripts/offline-checks.cjs
```

The offline checks run the built nodes against a fake HTTP layer. They need no network and no API key.

## Links

- Docs: https://docs.apiforsocialmedia.com
- API reference: https://docs.apiforsocialmedia.com/openapi/v1.yaml
- Pricing: https://apiforsocialmedia.com/pricing

## License

[MIT](LICENSE.md)

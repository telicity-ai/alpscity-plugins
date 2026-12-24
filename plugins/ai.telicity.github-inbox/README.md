# GitHub for Alpscity

Install GitHub from Browse Plugins. It needs Alpscity 0.0.11 or later. Search GitHub Repositories queries public repositories as you type, even while signed out. Each row shows the owner's avatar. More results load 30 at a time as you near the end of the list, up to the 1,000 GitHub returns for one search. If GitHub's limit for signed-out searches, ten requests a minute, stops a later page, the loaded rows stay and Retry loads the page again. Return opens the selected repository in a browser. Command + C copies its link.

Open GitHub Notifications and choose Connect GitHub. Choose an account and approve its use, or use the desktop's GitHub device sign-in when configured. The plugin receives account metadata and responses. The desktop handles credentials. A desktop without device sign-in can use an existing compatible connection. Disconnect it in Settings → Connections.

Unread threads appear first, grouped by repository. Return opens an item and marks it read. Use the actions menu to copy the link, mark a thread read, unsubscribe or mark everything read. Mark All as Read affects the entire account, including filtered threads. GitHub can finish large changes asynchronously. Refresh to check the result. GitHub may send notifications again after a mention or other activity. Some subjects have no item link and open the relevant repository page.

Check GitHub Notifications runs every five minutes. The first successful check sets a baseline. Later checks update the count and send one notification for newly unread threads. Each poll fetches the current unread list so reads on other devices lower the count. The plugin stores thread ids and update times, the account id, filter choice, last and earliest next check times and up to 500 recent actions locally. The plugin ignores stale unread flags for two minutes after a read, or ten minutes when GitHub queues the operation. Newer activity still appears immediately. Unsubscribing hides that version of the thread. A newer update can bring it back. It reads up to ten pages of 50 items per check. Above that limit the count shows 500+ unread. A large inbox shows up to 100 unread threads alongside recent history, with a notice that the view is partial. In Settings → Plugins, turn off **Notify about new items** to keep only the count or turn on **Show only participating** to filter the inbox and count.

## Access and verification

- Public HTTPS requests go to `api.github.com` for repository search and carry the search text. The desktop downloads the owners' avatars of the rows on screen from `avatars.githubusercontent.com`. Clipboard access copies the chosen link.
- The optional GitHub connector requests `notifications`. Its read and write permissions cover fetching notifications and the explicit inbox actions. Writes require a user action. The scheduled command reads only.
- See [GitHub's notification endpoints](https://docs.github.com/en/rest/activity/notifications) and [device sign-in](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow).

Run `bash scripts/build.sh ai.telicity.github-inbox` at the repository root. Tests use reduced response fixtures and fake accounts. They require no login.

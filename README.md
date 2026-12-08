# One Tree

One subreddit tends a single bonsai. Each UTC day brings a new brief, such as making room for the moon, and each signed-in Redditor gets one cut and can wire one surviving tip. Overnight, the community’s choices shape the same tree.

## Daily loop

1. Open the garden from the daily post. Watch yesterday’s branches fall and buds open, or select **Skip**. The first edition starts with a freshly planted tree. Visitors can watch before signing in.
2. Hover, tap, or drag near a branch to preview or select a cut. The **Brief fit** meter responds to the changing silhouette. After selecting a branch, choose **Wire** to bend a surviving tip. Use the arrow keys to select a branch or tip, and **[** and **]** to bend a tip with the keyboard.
3. Confirm to see your score, streak, agreement with other tenders, and the overnight forecast. A result compares your fitness gain with the best cut-only move from the same starting tree. A solo tender sees a welcome message until others join.
4. Select **Post to comments** to share the date, score, and streak under your Reddit username in the daily post’s pinned score thread. If Reddit declines the action, the game offers the same text to copy.
5. At midnight UTC, a branch falls if at least 34% of tenders, rounded up to a minimum of one, chose it or one of its ancestors. Surviving tips grow where there is room, and the median wire bend is applied to each surviving wired tip. On quiet days the tree grows with zero votes. The countdown leads to the next edition when it opens.

## Architecture

- `public/splash.html` is the inline post view. It shows a static Canvas preview, the daily brief, and the tender count. Its button opens `public/game.html` in Devvit’s expanded mode. The expanded view keeps the canvas art, preview meter, replay, sound toggle, and reduced-motion support.
- `src/shared/tree.ts` holds the deterministic seeded tree, brief selection, fitness, scoring, and growth. The client previews a cut locally. The server validates the cut and optional wire from the post’s saved tree and computes the ranked score using the same model.
- `src/server` reads the post and player from Reddit context. Redis transactions commit the vote, ranked receipt, and streak together. A repeated submission returns the saved score and streak with up-to-date community feedback. Rollover watches the same state and the closing day’s votes so a racing cut and rollover have a consistent order.
- The `daily-tree` scheduler runs at `00:00 UTC` with cron `0 0 * * *`. The install trigger and **Open today’s One Tree** moderator menu item share the same rollover and publication logic. Editions start at 1 and advance with UTC dates. A missed day is rolled forward with its recorded votes before posting the current edition. A publication lease and the date in Reddit post data let retries recover a post already created. [Devvit Scheduler](https://developers.reddit.com/docs/capabilities/server/scheduler)
- The server creates one pinned score thread per daily post and submits a spoiler-free reply with `runAs: 'USER'` after the player presses the share button. If an unapproved build attributes a comment to the app, it removes that comment and falls back to copy. [Reddit score comment guide](https://developers.reddit.com/docs/guides/best-practices/game-score-comments)

## Redis keys

Devvit scopes these keys to the subreddit installation. Dates use `YYYY-MM-DD` in UTC.

| Key                                                                | Value                                                                                                                     |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `tree:{subredditId}:state`                                         | Current tree version, first edition date, seeded brief, and overnight diff                                                |
| `tree:{date}:snapshot`                                             | Immutable opening tree and brief for the date, plus tender count, fallen branch IDs, and new bud IDs from the prior night |
| `tree:{date}:cuts`                                                 | Hash from Reddit user ID to the accepted cut, optional wire, and Reddit username                                          |
| `tree:{date}:user:{userId}`                                        | Ranked action, authoritative score, and streak at the time of play                                                        |
| `tree:streak:{userId}`                                             | Most recent tending date and consecutive-day count                                                                        |
| `tree:post-date:{postId}`                                          | UTC date tied to a daily post                                                                                             |
| `tree:{date}:post` and `tree:{date}:publish-lock`                  | Publication status or post ID and URL, plus a short-lived publication lease                                               |
| `tree:score-thread:{postId}` and `tree:score-thread:{postId}:lock` | Pinned comment ID and pin status, plus a short-lived creation lease                                                       |
| `tree:{date}:shared:{userId}`                                      | Short-lived share claim or posted receipt marker                                                                          |

## Develop and playtest

Use Node 24 and Devvit CLI 0.15.6. In the provided workspace, set `export PATH=/workspace/tools/node24/bin:$PATH` first.

```sh
npm install
npm test
```

The test script runs type checking, lint, unit tests, and both esbuild bundles. Server tests use local Reddit and Redis fixtures.

Set `devvit.json`’s `name` to your registered app slug before connecting to Reddit. With a developer account and a subreddit you moderate, run:

```sh
npx devvit login
npx devvit playtest r/<sub>
```

The install trigger creates the first daily post. For an existing installation, use **Open today’s One Tree** in the subreddit moderator menu. During playtest, use the app owner account to verify the comment is attributed to the player. Reddit enables user attribution for everyone after the app version is approved. [Devvit user actions](https://developers.reddit.com/docs/capabilities/server/userActions)

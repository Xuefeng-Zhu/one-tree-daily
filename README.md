# One Tree

One subreddit tends a single bonsai, and today's cuts and wire bends shape the tree everyone plays on tomorrow.

**Play:** [r/one_tree_daily_play](https://www.reddit.com/r/one_tree_daily_play/) (a new post opens every day at midnight UTC; open the newest one) · [Demo post](https://www.reddit.com/r/one_tree_daily_play/comments/1yfimxt/one_tree_2_tue_dec_8/)

[App listing](https://developers.reddit.com/apps/one-tree-daily) · [Devpost](https://devpost.com/software/one-tree) · [Trailer](https://youtu.be/Mg598DspRDA)

## How to play

1. Open today's Reddit post and select **Make your cut**. Read the day's brief and sign in to cut.
2. Tap or drag near a branch to choose your cut. The **Brief fit** meter shows whether it helps you meet the goal.
3. If you want to bend a surviving tip, select **Wire** and drag a marked tip.
4. Confirm your cut to see your score, streak, how many others made a similar cut, and a preview of tomorrow's tree based on the votes so far.

## Why it's a daily Reddit game

- Everyone starts with the same tree and gets one cut per UTC day. Gold marks show where other players cut, and you can check how many chose the same branch before you commit.
- Each post sets a shared brief, like making room for the moon or balancing the canopy. Weather changes the overnight rules. Frost, for example, makes cuts easier to pass and stops new buds from forming.
- At midnight UTC, votes decide which branches fall and how surviving tips bend. Come back to see whether your branch fell. Tend on consecutive days to keep your streak.
- Choose **Share to comments** to share your score and streak in the daily post's pinned score thread. The shared result keeps your cut a surprise.

## Accessibility and polish

- With the tree focused, use arrow keys to select a branch or tip. In **Wire** mode, use `[` and `]` to bend the tip.
- The overnight replay is skippable. Reduced motion skips the replay and cut animation and keeps the before-and-after views.
- Mute sound from the garden. The game works without Web Audio and remembers your preference when local storage is available.
- Visitors can watch without signing in. The Reddit post has a plain-text fallback, and score sharing offers clipboard copy or selectable text when direct posting is unavailable.

## Architecture

- `public/splash.html` shows the tree, brief, and tender count in the Reddit post. It opens `public/game.html` in Devvit's expanded mode.
- `src/shared/tree.ts` provides deterministic briefs, scoring, and growth. The client previews moves locally. The server validates them against the day's opening tree and scores the gain against the best cut-only move.
- `src/server/db.ts` commits the vote, score, and streak together in Redis. Retries return the saved score and streak with current feedback. Rollover watches the closing day's votes. A branch falls if at least 34% of players who tended chose it or an ancestor. Frost lowers the threshold to 25%. The required vote count rounds up, with a minimum of one. Each surviving wired tip takes the median bend.
- The `daily-tree` scheduler runs at midnight UTC (`0 0 * * *`). The install trigger and **Open today’s One Tree** moderator action use the same publication logic. Editions start at 1 and advance with UTC dates. The server rolls through missed dates before publishing today's post. A Redis lease and the date in Reddit post data let retries recover an already-created post. [Devvit Scheduler](https://developers.reddit.com/docs/capabilities/server/scheduler)
- The server pins a score thread and posts a reply with `runAs: 'USER'` when the player shares. If Reddit attributes the reply to the app, the server attempts to delete it and offers the score for copying. [Reddit score comment guide](https://developers.reddit.com/docs/guides/best-practices/game-score-comments)

## Redis keys

Devvit scopes Redis to each subreddit installation. Dates use `YYYY-MM-DD` in UTC. [Devvit Redis](https://developers.reddit.com/docs/capabilities/server/redis)

| Key                                                                | Value                                                                                                     |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `tree:{subredditId}:state`                                         | Current dated snapshot                                                                                    |
| `tree:{date}:snapshot`                                             | Opening tree, first edition date, brief, and the previous night's changes and vote summary when available |
| `tree:{date}:cuts`                                                 | User ID to cut, optional wire, and username                                                               |
| `tree:{date}:user:{userId}`                                        | Saved move, score, and streak                                                                             |
| `tree:streak:{userId}`                                             | Last tending date and consecutive-day count                                                               |
| `tree:hints:{userId}`                                              | Hints the player has seen                                                                                 |
| `tree:post-date:{postId}`                                          | Date tied to a Reddit post                                                                                |
| `tree:{date}:post` and `tree:{date}:publish-lock`                  | Publication status or post ID and URL, plus a short-lived publication lease                               |
| `tree:score-thread:{postId}` and `tree:score-thread:{postId}:lock` | Comment ID and pin status, plus a short-lived creation lease                                              |
| `tree:{date}:shared:{userId}`                                      | Short-lived share claim or posted marker                                                                  |

## Develop and playtest

Use Node 24 and Devvit CLI 0.15.6.

```sh
npm install
npm test
```

`npm test` runs type checking, lint, unit tests, and both esbuild bundles. Server tests use local Reddit and Redis fixtures.

Set `name` in `devvit.json` to your registered app slug. Sign in with your Reddit developer account and use a subreddit you moderate.

```sh
npx devvit login
npx devvit playtest r/your_test_subreddit
```

The install trigger creates the first daily post. On an existing installation, use **Open today’s One Tree** in the subreddit moderator menu. During playtest, use the app owner's account to verify comment attribution. Reddit enables user attribution for all players after app approval. [Devvit user actions](https://developers.reddit.com/docs/capabilities/server/userActions)

To try another day in the web prototype, open One Tree in the test harness and add `?date=YYYY-MM-DD` to the game URL. [Web test harness](https://gotd-pocs-3.vercel.app)

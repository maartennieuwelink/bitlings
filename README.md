<p align="center">
  <img src="docs/cover.png" alt="Bitlings: nine little pixel bots gathered around a fountain in a park" width="800">
</p>

<p align="center">
  <b>Your Orca bots, living in a pixel park.</b>
</p>

<p align="center">
  <a href="https://github.com/maartennieuwelink/bitlings/releases"><img src="https://img.shields.io/github/v/release/maartennieuwelink/bitlings?color=ffd23f&labelColor=2b2d5c" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/Orca-1.4.290%2B-3f7d3a?labelColor=2b2d5c" alt="Needs Orca 1.4.290 or newer">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/maartennieuwelink/bitlings?color=ff8a3d&labelColor=2b2d5c" alt="MIT license"></a>
</p>

Your bots do a lot of work you never see. Runs happen while you sleep, bots hand tasks to each other, and all you get is a list in a log. Bitlings gives every bot a little body and lets them loose in a park, right in Orca's sidebar. One look tells you who's busy, who's waiting on you and who's been chatting with whom.

## A day in the park

- A working bot pulls out its laptop. A bot that needs you hops up and down until you notice.
- When two bots message each other, they meet at the fountain for a chat.
- Finish a task and the bot jumps with a green ✓. If something fails, it gets a little rain cloud until you check in.
- Bots with nothing to do nap on a bench, and the pigeons scatter whenever someone walks past.
- The park follows your clock and calendar: lamps at night, blossom in spring, falling leaves in autumn, snow in winter.
- Double-click a bot to pet it. It does nothing useful. Do it anyway.

<p align="center">
  <img src="docs/screenshots/chat-local-400.png" alt="Two bots chatting at the fountain" width="260">
  <img src="docs/screenshots/plaza-life-400.png" alt="A bot with a rain cloud after a failed run, and a bot at work on its laptop" width="260">
  <img src="docs/screenshots/card-open-400.png" alt="A bot's card, with its wardrobe and what it did today" width="260">
</p>

## Dress them up

Click a Bitling to open its card. You can rename it, give it a new colour, see what it did today and open its chat in Orca.

The card also has a wardrobe. Items are earned by real work, so a crown means something: a bot with one has really finished a hundred runs. Hover over a locked item to see what it takes.

| Item | How to earn it |
| --- | --- |
| Party hat | Finish the first run |
| Glasses | Have a first chat with another bot |
| Nightcap | Finish a run that started between midnight and 5 am |
| Top hat | Finish 10 runs |
| Headphones | Chat with 3 different bots |
| Beanie | 7 days in a row with runs and no failures |
| Bow tie | Chat with other bots 25 times |
| Wizard hat | 30 days in a row with runs and no failures |
| Crown | Finish 100 runs |

## Install

```sh
orca plugin install maartennieuwelink/bitlings
```

Orca shows you what Bitlings will be allowed to do and asks you to approve it. After that, open **Bitlings** from Orca's right sidebar. You need Orca 1.4.290 or newer.

## Your bots stay yours

Bitlings only watches. It never changes a bot's files, never sends a bot a message and never goes online. The one thing it does for you is open a bot's chat when you click the button on its card. Names, outfits and history stay in the plugin's own folder on your machine.

What it asks Orca for:

- `storage:own` to remember runs, chats and earned items.
- `workspace:read` to find the workspace each bot lives in.
- `agent:read` to see whether a bot is working or waiting for you.

To see your bots, it runs a few read-only `orca` commands: `bot list`, `bot chats`, `orchestration inbox`, `automations runs` and `automations list`, plus `bot chats open` when you ask it to open a chat.

## Hacking on it

```sh
orca plugin test .      # run the tests
orca plugin validate .  # check the manifest
orca plugin dev load .  # load your copy into Orca
```

The park itself lives in `src/core` and knows nothing about Orca, so you can change how the park looks or behaves without touching the Orca side. Ideas, bugs and new hats are welcome as issues or pull requests.

## License

MIT, see [LICENSE](LICENSE).

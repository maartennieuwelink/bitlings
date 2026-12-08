# BotPlaza

A pixel-art plaza for your Orca bots. Each bot shows up as a little "cousin" walking around a tabbed plaza. You can see at a glance who is working, who needs you and who has been chatting with whom. Click a cousin to open its card: it stands still while you look. From the card you can rename it, pick its colour, dress it up and open the bot's chat.

The plaza is a little park:
- Sleepy bots nap on the benches, and chats happen at the fountain.
- Pigeons peck around the square until someone walks by.
- It gets dark when it does outside, and the park follows the seasons: blossom in spring, orange leaves in autumn, snow in winter.

The park also shows how your bots are doing:
- A bot jumps with a ✓ when it finishes a task.
- A bot gets a little rain cloud when something failed. The cloud stays until you open its card.
- The card shows the bot's day: runs, chats and an estimate of the cost.

Double-click a bot to pet it.

![A bot card open on the plaza](docs/screenshots/card-open-300.png)
![A chat between two bots](docs/screenshots/chat-local-400.png)

## Achievements

Bots earn accessories from their real activity. Nothing is faked, and items are never taken away.

| Item | How it is earned |
| --- | --- |
| Party hat | First finished run |
| Top hat | 10 finished runs |
| Glasses | First chat with another bot |
| Beanie | 7 days in a row with finished runs and no failed ones |
| Headphones | Chatted with 3 different bots |
| Nightcap | A finished run that started between midnight and 5 am |
| Bow tie | 25 chats with other bots |
| Wizard hat | 30 days in a row with finished runs and no failed ones |
| Crown | 100 finished runs |

Every bot also gets a free Santa hat from the start.

## Privacy

BotPlaza is read-only toward your bots. It never edits a bot's files and never sends a message to a bot. The one thing it does is open a bot's chat tab when you ask it to. It makes no network calls, and no data leaves your machine.

## What it asks for, and why

- `storage:own`: keeps BotPlaza's own history (runs, bot-to-bot chats, earned items) in the plugin's own folder.
- `workspace:read`: finds the workspace each bot lives in.
- `agent:read`: shows whether a bot's agent is working or waiting for you.

BotPlaza also runs the `orca` command-line tool, read-only, from its worker. This is how it sees your bots, their run history and bot-to-bot messages. It is limited to `bot list`, `bot chats` (and `bot chats open` to open a chat), `orchestration inbox`, `automations runs` and `automations list`.

## Known limitations

- Only macOS is tested. Windows and Linux are untested and may not work.
- Bots must be registered Orca bots.
- It relies on the JSON output of the Orca CLI, which may change between Orca versions.
- Orca keeps bot-to-bot mail for only a few hours, so BotPlaza keeps its own history from the moment it is installed. Earlier chats will not appear.

## Development

```sh
orca plugin test .      # run the tests
orca plugin validate .  # check the manifest
orca plugin dev load .  # load it into Orca from this folder
```

## License

MIT, see [LICENSE](LICENSE).

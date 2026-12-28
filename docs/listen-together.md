# Listen Together

Open a chat and press the music button in its header. **Start listening** (or **Join**, if someone already is), then paste a YouTube video or playlist link. Everyone listening shares one queue and hears the same moment of the same song. Play, pause, seek, skip and queue changes apply to everyone. Volume is yours alone. The video shows in the pane. In a call it moves into the call instead: a card beside the faces with the video, the player and the queue (a slim bar along the bottom when there's little room). The music button shows and hides it. Close the pane and the music plays on, with small controls at the bottom of the sidebar in every chat.

It works in chats with up to 50 people, all using Hyper. A session lasts as long as someone is listening.

## How it works

- `src/features/listen/sync.ts` holds the session. There is no host: each Hyper keeps a full copy, and copies merge to the same result even if messages cross, repeat or go missing. `tests/integration/listen.test.mjs` runs several copies against each other over a simulated network.
- Messages (`io.hyper.listen`) go encrypted from device to device, not into the chat. They leave no history, unread count or push notification. `src/platform/web/listen.ts` and `src-tauri/src/matrix/listen.rs` send them and only accept encrypted ones from people in that chat.
- `src/features/listen/youtube.ts` drives YouTube's embedded player through `postMessage`. YouTube's own script never runs inside Hyper; the player is confined to its frame.
- `src/features/listen/ListenPlayer.tsx` keeps the player at the shared position and jumps when it is off by more than 0.8 seconds, such as after an ad.
- Only the picture shows, and it can't be clicked. YouTube's title, buttons and suggestions sit at the edges of its frame, so the frame is made taller and cropped, and captions are turned off. The song's thumbnail covers the video while it's paused and for about 4 seconds after it starts or jumps, until YouTube's middle button fades. If the browser blocks the sound from starting, the whole YouTube player shows so you can click it.

YouTube sees each listener's IP address and what they play, as with any embedded video.

## Limits

- Videos that can't be played outside YouTube are skipped for everyone.
- YouTube gives embedded players the first 200 videos of a playlist, which must be public or unlisted. The queue holds 500.
- YouTube's terms ask for its player to stay visible, which it doesn't with the pane closed, and not to have parts of it covered. That was a deliberate choice while Hyper has a handful of users; reconsider it before a wider release.
- YouTube refuses to play for pages without a web address. Linux desktop builds use one it may not accept (error 153); this is untested.

In the playground, Mira is listening in every chat. `hyperListen("!a")` in the console is her side of a chat.
